/* SUN FILM public page — white gallery redesign (2027-01-02)
   Logic ported from live index.html (Jan 1 copy): code decryption/validation,
   discount calc (code vs free-slot vs bulk vs sale, tiered/stackable),
   owned-lookup, order submit (relay first, FormSubmit fallback rules).
   Data is read at runtime from shop-data.json — nothing promo-specific is
   hardcoded here. */
(function (global) {
  "use strict";
  var SEARCH = (typeof module !== "undefined" && typeof require === "function")
    ? require("./search-data.js")
    : { SITUATIONS: global.SITUATIONS || [], OLD_NAME_ALIASES: global.OLD_NAME_ALIASES || {} };
  var SITUATIONS = SEARCH.SITUATIONS, OLD_NAME_ALIASES = SEARCH.OLD_NAME_ALIASES;

  var CAT_LABEL = { special: "스페셜 프리셋", season: "시즌 프리셋", canon: "캐논 픽쳐스타일", nikon: "니콘 픽쳐컨트롤", bundle: "일괄 구매자 전용", set: "할인 패키지", free: "무료배포" };
  var TABS = [
    { key: "all", label: "전체" }, { key: "sets", label: "할인 패키지" },
    { key: "special", label: "스페셜 프리셋" }, { key: "season", label: "시즌 프리셋" },
    { key: "canon", label: "캐논 픽쳐스타일" }, { key: "nikon", label: "니콘 픽쳐컨트롤" }
  ];
  var BULK_SCOPE_CATS = { "special+season": ["special", "season"], special: ["special"], season: ["season"], canon: ["canon"], nikon: ["nikon"] };
  var BULK_SCOPE_LABEL = { "special+season": "스페셜+시즌 프리셋", special: "스페셜 프리셋", season: "시즌 프리셋", canon: "캐논 픽쳐스타일", nikon: "니콘 픽쳐컨트롤" };
  var CODE_SCOPE_LABEL = { all: "전체", special: "스페셜", season: "시즌", canon: "캐논", nikon: "니콘", set: "세트", bundle: "일괄 구매자 전용" };
  var GENRES = ["인물", "스트릿", "일상", "필름"];
  var RELAY = "https://ai-office-relay-nith.onrender.com";
  var SELLER_EMAIL = "ahr1011@gmail.com";
  var BANK = "토스뱅크 100006810198 안형록"; /* shown only on completion, as live */
  var NEW_BADGE_FROM = 1798210800000; /* live: manual products created after 2026-12-26, 30 days */

  function won(n) { return (Number(n) || 0).toLocaleString("ko-KR") + "원"; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function nameHtml(name) { return esc(name).replace(/_/g, "_<wbr>"); }
  function rateLabel(r) { return (Math.round(r * 10) / 10).toString().replace(/\.0$/, ""); }
  function normSearchText(v) { return String(v || "").toLowerCase().replace(/[^0-9a-z\uAC00-\uD7A3]+/g, ""); }
  function normQ(v) { return normSearchText(v); }

  /* ---------- data normalization ---------- */
  function parseTime(v, isEnd) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return v;
    var s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += isEnd ? "T23:59:59+09:00" : "T00:00:00+09:00";
    var t = Date.parse(s);
    return isFinite(t) ? t : null;
  }
  function normalizeProduct(e) {
    var cat = e.category || e.cat || "";
    var isSet = cat === "set";
    var original = Number(e.originalPrice) || Number(e.basePrice) || Number(e.price) || 0;
    return {
      id: Number(e.id), name: String(e.name || ""), cat: cat,
      price: isSet ? original : (Number(e.price) || original),
      setPrice: isSet ? (Number(e.price) || null) : null,
      setRate: isSet ? (Number(e.setDiscountPercent) || (original ? Math.round((1 - (Number(e.price) || 0) / original) * 100) : 0)) : 0,
      components: (e.components || e.componentIds || []).map(Number),
      componentNames: e.componentNames || [],
      active: e.active !== false, manual: !!e.manual, free: !!e.free,
      createdAt: Number(e.createdAt) || 0, desc: e.description || e.desc || "",
      blog: e.blogUrl || e.blog || "", genres: Array.isArray(e.genres) ? e.genres : [],
      fix: Number(e.fix) || 0, renewed: !!e.renewed,
      guideReady: e.guideReady, img: e.img || "",
      discountPercent: Number(e.discountPercent) || 0,
      salePrice: null, saleStartsAt: parseTime(e.saleStartsAt), saleEndsAt: parseTime(e.saleEndsAt, true),
      sales2526: Number(e.sales2526) || 0, recentQuantity: 0, lastSoldAt: "",
      alltimeRank: 0, recentRank: 0
    };
  }
  function normalizeBulk(e, i) {
    var scope = String(e.scope || "").trim();
    if (!BULK_SCOPE_CATS[scope]) return null;
    return { id: String(e.id || ("bulk-" + i + "-" + scope)), scope: scope, cats: BULK_SCOPE_CATS[scope].slice(),
      name: String(e.name || ""), desc: String(e.description || ""), rate: Number(e.discountPercent) || 0,
      active: e.active !== false, manual: !!e.manual, order: i,
      startsAt: parseTime(e.startsAt), endsAt: parseTime(e.endsAt, true) };
  }
  function normalizeSlot(raw) {
    var out = {};
    if (!raw || typeof raw !== "object") return out;
    ["season", "special", "canon", "nikon"].forEach(function (cat) {
      var c = raw[cat]; if (!c || typeof c !== "object") return;
      var buy = Number(c.buy), free = Number(c.free);
      var startsAt = parseTime(c.startsAt), endsAt = parseTime(c.endsAt, true);
      out[cat] = { enabled: !!c.enabled, buy: buy || 0, free: free || 0, startsAt: startsAt, endsAt: endsAt,
        valid: buy > 0 && free > 0 && startsAt != null && endsAt != null && endsAt > startsAt };
    });
    return out;
  }
  function computeRanks(list, key) {
    var sorted = list.filter(function (p) { return (Number(p[key]) || 0) > 0; })
      .sort(function (a, b) { return (Number(b[key]) || 0) - (Number(a[key]) || 0); });
    var ranks = {}, rank = 0, prev = null;
    sorted.forEach(function (p, i) { var v = Number(p[key]) || 0; if (v !== prev) { rank = i + 1; prev = v; } ranks[p.id] = rank; });
    return ranks;
  }
  function refreshRanks(products) {
    var preset = products.filter(function (p) { return p.cat === "special" || p.cat === "season"; });
    var canon = products.filter(function (p) { return p.cat === "canon"; });
    var nikon = products.filter(function (p) { return p.cat === "nikon"; });
    var ra = computeRanks(preset, "sales2526"), ca = computeRanks(canon, "sales2526"), na = computeRanks(nikon, "sales2526");
    function uniqueRecent(list) {
      var sorted = list.filter(function (p) { return (Number(p.recentQuantity) || 0) > 0; }).sort(function (a, b) {
        return ((Number(b.recentQuantity) || 0) - (Number(a.recentQuantity) || 0)) ||
          String(b.lastSoldAt || "").localeCompare(String(a.lastSoldAt || "")) ||
          ((Number(b.sales2526) || 0) - (Number(a.sales2526) || 0));
      });
      var r = {}; sorted.forEach(function (p, i) { r[p.id] = i + 1; }); return r;
    }
    var rr = uniqueRecent(preset), cr = uniqueRecent(canon), nr = uniqueRecent(nikon);
    products.forEach(function (p) {
      p.alltimeRank = ra[p.id] || ca[p.id] || na[p.id] || 0;
      p.recentRank = rr[p.id] || cr[p.id] || nr[p.id] || 0;
    });
  }
  /* 첫구매자용 패키지 (2027-01-03): 시즌 인기 3종 + 스페셜 1종, 50,000원 -> 35,000원.
     관리자 동기화가 shop-data에서 세트를 지워도 공개 페이지에 남도록 여기서 보충한다.
     할인코드 미적용(codeAppliesToSet), 기존 구매분 제외는 세트 공통 규칙을 따른다. */
  var FIRST_BUYER_SET = { id: 181, name: "첫구매자용 인기 프리셋 4종 패키지", category: "set",
    price: 35000, originalPrice: 50000, setDiscountPercent: 30, active: true, manual: true,
    components: [47, 33, 29, 3],
    componentNames: ["인물 스냅-3 여친전용", "108_Chorme film / HC", "112_누구에게나추천하는프리셋", "맑은겨울"],
    description: "처음 구매하시는 분을 위한 인기 프리셋 4종 구성입니다. 시즌 프리셋 인물 스냅-3 여친전용 · 108_Chorme film / HC · 112_누구에게나추천하는프리셋과 스페셜 프리셋 맑은겨울을 함께 드립니다. 이미 구매한 구성품은 제외한 가격으로 계산됩니다.",
    fix: 9, fileCount: 14, genres: [] };
  function createState(data) {
    var rawProducts = (data.products || []).slice();
    if (!rawProducts.some(function (e) { return Number(e.id) === FIRST_BUYER_SET.id; })) rawProducts.push(FIRST_BUYER_SET);
    var products = rawProducts.map(normalizeProduct).filter(function (p) { return p.id > 0; });
    var byId = {}; products.forEach(function (p) { byId[p.id] = p; });
    if (Array.isArray(data.salesStats)) {
      var recent = {}, last = {};
      data.salesStats.forEach(function (st) { recent[st.productId] = Number(st.recentQuantity) || 0; last[st.productId] = st.lastSoldAt || ""; });
      products.forEach(function (p) { p.recentQuantity = recent[p.id] || 0; p.lastSoldAt = last[p.id] || ""; });
    }
    refreshRanks(products);
    return {
      data: data, products: products, byId: byId,
      bulkPackages: (data.bulkPackages || []).map(normalizeBulk).filter(Boolean),
      slotCfgs: normalizeSlot(data.slotDiscount),
      timeSalePaused: !!data.timeSalePaused, setPackagesPaused: !!data.setPackagesPaused,
      sampleOverrides: (data.sampleOverrides && typeof data.sampleOverrides === "object") ? data.sampleOverrides : {},
      deliveryNotice: data.deliveryNotice || "",
      discountNotice: data.discountNotice || (data.discountNoticeTitle ? { title: data.discountNoticeTitle, url: data.discountNoticeUrl || "" } : null),
      cart: {}, slotFreeIds: [], preferredBulk: {},
      ownedIds: {}, ownedLookupName: "", ownedLookupEmail: "",
      appliedCode: null, appliedStackCode: null, discountCodes: extractCodes(data), freeProducts: []
    };
  }
  function isActive(p) { return !!(p && p.active !== false); }
  function isSet(p) { return !!p && p.cat === "set"; }
  function isFree(p) { return !!p && (p.cat === "free" || p.free); }
  function idsIn(st, cat) { return st.products.filter(function (p) { return p.cat === cat && isActive(p) && !isFree(p); }).map(function (p) { return p.id; }); }
  function cartIds(st) { return Object.keys(st.cart).filter(function (id) { return st.cart[id] && st.byId[id]; }).map(Number); }
  function isOwned(st, id) { return !!st.ownedIds[id]; }
  function sellable(st) { return st.products.filter(function (p) { return isActive(p) && p.cat !== "bundle" && !isFree(p); }); }

  /* ---------- search (live: name + old-name aliases + situation words) ---------- */
  var QUERY_STOPWORDS = ["때", "날", "사진", "프리셋", "추천", "어울리는", "좋은", "맞는", "보정", "색감", "느낌", "쓸", "사용할", "찍은", "찍을", "찍기", "올", "오는", "오면", "내리는", "내릴", "내리면", "하기", "할", "상황", "환경", "조건", "장면", "경우", "곳", "데", "속", "가서", "갈", "있는", "없는", "같은", "처럼"];
  function stripToken(t) {
    var endings = ["에서는", "에서도", "에서", "으로", "에게", "한테", "까지", "부터", "처럼", "같이", "보다", "마다", "조차", "마저", "에", "로", "을", "를", "이", "가", "은", "는", "도", "만", "의", "와", "과"];
    for (var i = 0; i < endings.length; i++) { var e = endings[i]; if (t.length > e.length && t.slice(-e.length) === e) return t.slice(0, -e.length); }
    return t;
  }
  function queryTokens(q) {
    var raw = String(q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    var tokens = raw.filter(function (t) { return QUERY_STOPWORDS.indexOf(t) < 0; }).map(stripToken)
      .filter(function (t) { return QUERY_STOPWORDS.indexOf(t) < 0; });
    return tokens.length ? tokens : raw.map(stripToken);
  }
  function situationsForQuery(q) {
    var n = normQ(q), out = []; if (!n) return out;
    SITUATIONS.forEach(function (s) {
      var words = [normQ(s.label)].concat((s.keywords || []).map(normQ));
      for (var j = 0; j < words.length; j++) { var w = words[j]; if (w && w.length >= 2 && n.indexOf(w) >= 0) { out.push(s); break; } }
    });
    return out;
  }
  function productMatchesQuery(p, q) {
    var tokens = queryTokens(q); if (!tokens.length) return true;
    var name = p.name.toLowerCase();
    var hay = normSearchText(p.name) + "|" + (OLD_NAME_ALIASES[p.id] || []).map(normSearchText).join("|");
    return tokens.every(function (t) {
      if (name.indexOf(t) >= 0) return true;
      if (hay.indexOf(normSearchText(t)) >= 0) return true;
      var ss = situationsForQuery(t);
      return ss.length > 0 && ss.every(function (s) { return s.ids.indexOf(p.id) >= 0; });
    });
  }
  function visibleProducts(st, opts) {
    opts = opts || {};
    var cat = opts.cat || "all", q = String(opts.query || "").trim().toLowerCase();
    var genre = opts.genre || "전체", situation = opts.situation || "";
    if (cat === "sets") return [];
    /* strong name/alias match narrows to those products (live behavior) */
    var strongIds = null;
    if (q) {
      var nq = normSearchText(q), nqStem = nq.replace(/(날|때|사진|프리셋)$/, "");
      var isSituationWord = SITUATIONS.some(function (s) {
        return [s.label].concat(s.keywords || []).some(function (w) { var nw = normSearchText(w); return nw === nq || nw === nqStem; });
      });
      if (nq.length >= 2 && !isSituationWord) {
        var strong = st.products.filter(function (p) {
          return [p.name].concat(OLD_NAME_ALIASES[p.id] || []).some(function (t) { return normSearchText(t).indexOf(nq) >= 0; });
        });
        if (strong.length) strongIds = strong.map(function (p) { return p.id; });
      }
    }
    var out = st.products.filter(function (p) {
      if (!isActive(p) || isSet(p)) return false;
      if (isFree(p)) return cat === "all" && !!st.appliedCode && !!st.appliedCode.revealFree && (!q || p.name.toLowerCase().indexOf(q) >= 0);
      if (cat === "owned") { if (!isOwned(st, p.id)) return false; }
      else if (cat !== "all" && p.cat !== cat) return false;
      if (genre !== "전체" && (cat === "all" || cat === "special" || cat === "season")) {
        if (p.cat !== "special" && p.cat !== "season") return false;
        if ((p.genres || []).indexOf(genre) < 0) return false;
      }
      if (situation && cat !== "owned") {
        var sit = SITUATIONS.filter(function (s) { return s.key === situation; })[0];
        if (!sit || sit.ids.indexOf(p.id) < 0) return false;
      }
      if (strongIds && strongIds.indexOf(p.id) < 0) return false;
      if (q && !productMatchesQuery(p, q)) return false;
      return true;
    });
    if (opts.sortPopular) {
      out = out.slice().sort(function (a, b) {
        return ((b.recentQuantity || 0) - (a.recentQuantity || 0)) || ((b.sales2526 || 0) - (a.sales2526 || 0));
      });
    } else {
      /* new manual products first in category (live), then catalog order */
      out = out.slice().sort(function (a, b) {
        var an = a.manual && a.createdAt >= NEW_BADGE_FROM ? 1 : 0, bn = b.manual && b.createdAt >= NEW_BADGE_FROM ? 1 : 0;
        return bn - an;
      });
    }
    return out;
  }

  /* ---------- discount codes: decryption + validation (live) ---------- */
  function base64Bytes(s) {
    try {
      var bin = (typeof atob === "function") ? atob(String(s || "")) : Buffer.from(String(s || ""), "base64").toString("binary");
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (e) { return null; }
  }
  function extractCodes(data) {
    if (!data || !Array.isArray(data.codes)) return [];
    var list = [];
    data.codes.forEach(function (e) {
      if (!e || Number(e.v) !== 1) return;
      var salt = base64Bytes(e.s), iv = base64Bytes(e.iv), d = base64Bytes(e.d);
      if (!salt || salt.length !== 16 || !iv || iv.length !== 12 || !d || d.length <= 16) return;
      list.push({ s: salt, iv: iv, d: d });
    });
    return list;
  }
  function normalizeCode(s) { return String(s || "").trim().toUpperCase(); }
  function normalizeScope(raw) {
    if (raw === undefined || raw === null) return ["all"];
    var list = Array.isArray(raw) ? raw : String(raw).split(/[,\s]+/), out = [];
    function push(v) { if (out.indexOf(v) < 0) out.push(v); }
    list.forEach(function (v) {
      var k = String(v || "").trim().toLowerCase();
      var ko = { "전체": "all", "스페셜": "special", "시즌": "season", "캐논": "canon", "니콘": "nikon", "세트": "set", "일괄구매전용": "bundle", "일괄 구매자 전용": "bundle" };
      if (ko[k]) k = ko[k];
      if (k === "preset" || k === "presets" || k === "프리셋") { push("special"); push("season"); }
      else if (CODE_SCOPE_LABEL[k]) push(k);
    });
    return out;
  }
  function parseLimit(v, isInt) { var n = Number(v); return isFinite(n) && n > 0 ? (isInt ? Math.floor(n) : n) : null; }
  function parseCodeTiers(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map(function (tr) {
      if (!tr || typeof tr !== "object") return null;
      var pct = Number(tr.percent);
      if (!isFinite(pct) || pct <= 0 || pct > 100) return null;
      var mi = parseLimit(tr.minItems, true), ma = parseLimit(tr.minAmount);
      if (!mi && !ma) return null;
      return { minItems: mi, minAmount: ma, percent: pct };
    }).filter(Boolean).sort(function (a, b) { return a.percent - b.percent; });
  }
  function codeEntryOf(entry) {
    if (!entry || typeof entry !== "object") return null;
    var code = entry.code || entry.couponCode || entry.promoCode || entry.discountCode || entry.name;
    if (!code) return null;
    var revealId = Number(entry.revealFreeProductId);
    var revealFreeProductId = isFinite(revealId) && revealId > 0 && Math.floor(revealId) === revealId ? revealId : null;
    var stackable = entry.stackable === true || entry.stackable === 1;
    return {
      code: String(code).trim(), percent: Number(entry.percent) || 0,
      active: entry.active !== false && !/^(inactive|disabled|expired|off|stopped)$/i.test(String(entry.status || "")),
      stackable: stackable, existingBuyerOnly: entry.existingBuyerOnly === true || entry.existingBuyerOnly === 1,
      maxTotalDiscountPercent: stackable ? parseLimit(entry.maxTotalDiscountPercent) : null,
      revealFree: entry.revealFree === true || !!revealFreeProductId || (Array.isArray(entry.freeProducts) && entry.freeProducts.length > 0),
      revealFreeProductId: revealFreeProductId,
      scope: normalizeScope(entry.scope),
      minOrderAmount: parseLimit(entry.minOrderAmount), maxDiscountAmount: parseLimit(entry.maxDiscountAmount),
      minItems: parseLimit(entry.minItems, true), tiers: parseCodeTiers(entry.tiers),
      startsAt: parseTime(entry.startsAt), endsAt: parseTime(entry.endsAt, true),
      freeProducts: Array.isArray(entry.freeProducts) ? entry.freeProducts : null
    };
  }
  function isValidCodeEntry(c, now) {
    now = now || Date.now();
    return !!c && !!c.active && (c.percent > 0 || c.revealFree || c.revealFreeProductId) &&
      !(c.startsAt && now < c.startsAt) && !(c.endsAt && now >= c.endsAt);
  }
  function decryptCodePayload(entry, target, subtle) {
    subtle = subtle || (global.crypto && global.crypto.subtle);
    if (!subtle || typeof TextEncoder === "undefined") return Promise.resolve(null);
    return subtle.importKey("raw", new TextEncoder().encode(target), "PBKDF2", false, ["deriveKey"])
      .then(function (km) { return subtle.deriveKey({ name: "PBKDF2", salt: entry.s, iterations: 100000, hash: "SHA-256" }, km, { name: "AES-GCM", length: 256 }, false, ["decrypt"]); })
      .then(function (key) { return subtle.decrypt({ name: "AES-GCM", iv: entry.iv }, key, entry.d); })
      .then(function (buf) { try { var p = JSON.parse(new TextDecoder().decode(buf)); return (p && typeof p === "object" && !Array.isArray(p)) ? p : null; } catch (e) { return null; } })
      .catch(function () { return null; });
  }
  /* returns {entry} or {error: 'expired'|'notyet'|'existingbuyer'|'invalid'} */
  function decryptValidCode(st, raw, subtle) {
    var target = normalizeCode(raw), lastError = null, i = 0;
    if (!target) return Promise.resolve({ error: "invalid" });
    function next() {
      if (i >= st.discountCodes.length) return Promise.resolve({ error: lastError || "invalid" });
      return decryptCodePayload(st.discountCodes[i++], target, subtle).then(function (payload) {
        if (!payload) return next();
        var entry = codeEntryOf(payload);
        if (!entry || normalizeCode(entry.code) !== target) return next();
        if (!isValidCodeEntry(entry)) { lastError = (entry.startsAt && Date.now() < entry.startsAt) ? "notyet" : "expired"; return next(); }
        if (entry.existingBuyerOnly && !st.ownedLookupName) { lastError = "existingbuyer"; return next(); }
        if (entry.freeProducts && entry.revealFreeProductId)
          entry.freeProducts = entry.freeProducts.filter(function (fp) { return fp && Number(fp.id) === entry.revealFreeProductId; });
        return { entry: entry };
      });
    }
    return next();
  }
  function codeFailMessage(code, error) {
    var c = normalizeCode(code);
    if (error === "expired") return c + " 코드는 사용 기간이 끝나 적용되지 않았어요.";
    if (error === "notyet") return c + " 코드는 아직 사용 기간이 시작되지 않았어요.";
    if (error === "existingbuyer") return "기존 구매자 전용 코드예요. 기존 구매 내역 조회를 먼저 한 뒤 코드를 입력해 주세요.";
    return c + " 코드는 사용할 수 없어요. 철자를 확인해 주세요.";
  }

  /* ---------- pricing core (live totals/slotEval, same decision order) ---------- */
  function saleState(st, p, now) {
    if (st.timeSalePaused && p && p.saleEndsAt) return null;
    if (!isActive(p) || isSet(p)) return null;
    now = now || Date.now();
    var pct = p.discountPercent || 0;
    if (!(pct > 0)) return null;
    if (p.saleStartsAt && now < p.saleStartsAt) return null;
    if (p.saleEndsAt && now >= p.saleEndsAt) return null;
    var price = Math.round(p.price * (100 - pct) / 100);
    if (price >= p.price) return null;
    return { price: price, off: p.price - price, rate: pct, endsAt: p.saleEndsAt || null, timed: !!p.saleEndsAt };
  }
  function codeAppliesToCat(st, cat, code) {
    code = code || st.appliedCode;
    if (!code) return false;
    var scope = code.scope || ["all"];
    return scope.indexOf("all") >= 0 || scope.indexOf(cat) >= 0;
  }
  function codeAppliesToCats(st, cats, code) { code = code || st.appliedCode; return !!code && cats.length > 0 && cats.every(function (c) { return codeAppliesToCat(st, c, code); }); }
  function setOwnedInfo(st, p) {
    var ownedSub = 0, ownedN = 0;
    (p.components || []).forEach(function (id) { if (isOwned(st, id)) { ownedN++; ownedSub += st.byId[id] ? st.byId[id].price : 0; } });
    return { ownedN: ownedN, ownedSub: ownedSub };
  }
  function setOriginal(p) { return p.price; }
  function setPersonalOriginal(st, p) { return Math.max(0, setOriginal(p) - setOwnedInfo(st, p).ownedSub); }
  function setPersonalPrice(st, p) {
    var o = setOriginal(p), info = setOwnedInfo(st, p);
    if (!info.ownedSub || !(o > 0)) return p.setPrice;
    return Math.max(0, p.setPrice - Math.round(info.ownedSub * p.setPrice / o));
  }
  function setPersonalAmount(st, p) { return Math.max(0, setPersonalOriginal(st, p) - setPersonalPrice(st, p)); }
  function codeAppliesToSet(st, p, code) {
    if (p && p.id === FIRST_BUYER_SET.id) return false; /* 첫구매자 패키지는 할인코드와 겹치지 않는다 */
    code = code || st.appliedCode;
    if (!code) return false;
    var scope = code.scope || ["all"];
    if (scope.indexOf("all") >= 0 || scope.indexOf("set") >= 0) return true;
    var cats = {}; (p.components || []).forEach(function (id) { var c = st.byId[id]; if (c) cats[c.cat] = true; });
    return Object.keys(cats).every(function (c) { return scope.indexOf(c) >= 0; });
  }
  function cartSubtotal(st) {
    return cartIds(st).reduce(function (sum, id) { var p = st.byId[id]; return sum + (isSet(p) ? setPersonalOriginal(st, p) : p.price); }, 0);
  }
  function codeTargetCount(st, code) {
    code = code || st.appliedCode;
    if (!code) return 0;
    var n = 0;
    cartIds(st).forEach(function (id) {
      var p = st.byId[id]; if (!p || !isActive(p)) return;
      if (isSet(p)) { if (setOriginal(p) > 0 && (codeAppliesToSet(st, p, code) || p.id === FIRST_BUYER_SET.id)) n++; } /* 첫구매자 패키지는 코드 할인 대상은 아니지만 최소 개수에는 1개로 센다 */
      else if (p.cat !== "bundle" && p.price > 0 && codeAppliesToCat(st, p.cat, code)) n++;
    });
    return n;
  }
  function codeGateBlocked(st, code) { code = code || st.appliedCode; return !!(code && code.existingBuyerOnly && !st.ownedLookupName); }
  function effectiveCodePercent(st, code) {
    code = code || st.appliedCode;
    if (!code || codeGateBlocked(st, code)) return 0;
    var pct = 0;
    var minOrderMet = !code.minOrderAmount || cartSubtotal(st) >= code.minOrderAmount;
    var minItemsMet = !code.minItems || codeTargetCount(st, code) >= code.minItems;
    if (minOrderMet && minItemsMet) pct = code.percent || 0;
    (code.tiers || []).forEach(function (tr) {
      if (tr.minItems && codeTargetCount(st, code) < tr.minItems) return;
      if (tr.minAmount && cartSubtotal(st) < tr.minAmount) return;
      pct = Math.max(pct, tr.percent);
    });
    return pct;
  }
  function stackableCode(st) { return !!(st.appliedStackCode && st.appliedStackCode.stackable && !codeGateBlocked(st, st.appliedStackCode)); }
  function stackAmountFor(st, sub, baseDisc, cats) {
    if (!stackableCode(st) || !(sub > 0)) return 0;
    if (cats && !codeAppliesToCats(st, cats, st.appliedStackCode)) return 0;
    var pct = effectiveCodePercent(st, st.appliedStackCode); if (!(pct > 0)) return 0;
    baseDisc = Math.max(0, Math.min(sub, baseDisc || 0));
    var before = sub - baseDisc;
    var add = before - Math.round(before * (100 - pct) / 100);
    var cap = st.appliedStackCode.maxTotalDiscountPercent;
    if (cap) { var maxTotal = sub - Math.round(sub * (100 - cap) / 100); add = Math.min(add, Math.max(0, maxTotal - baseDisc)); }
    return add > 0 ? add : 0;
  }
  function codeAmountFor(st, sub, cats) {
    if (!st.appliedCode || !(sub > 0) || !codeAppliesToCats(st, cats || [])) return 0;
    var pct = effectiveCodePercent(st); if (!(pct > 0)) return 0;
    var off = sub - Math.round(sub * (100 - pct) / 100);
    return off > 0 ? off : 0;
  }
  function codeDiscountItem(st, p) {
    if (isSet(p) || !isActive(p) || p.cat === "bundle" || !(p.price > 0)) return null;
    var sale = saleState(st, p), baseOff = sale ? sale.off : 0, normalOff = 0;
    if (st.appliedCode && codeAppliesToCat(st, p.cat)) {
      var pct = effectiveCodePercent(st);
      if (pct > 0) normalOff = p.price - Math.round(p.price * (100 - pct) / 100);
    }
    baseOff = Math.max(baseOff, normalOff);
    if (stackableCode(st)) {
      var add = stackAmountFor(st, p.price, baseOff, [p.cat]);
      if (add > 0) return { price: p.price - baseOff - add, off: baseOff + add, addOff: add, baseOff: baseOff, rate: (baseOff + add) / p.price * 100, source: "code", stackable: true };
    }
    if (!(normalOff > 0)) return null;
    return { price: p.price - normalOff, off: normalOff, rate: normalOff / p.price * 100, source: "code" };
  }
  function effDiscount(st, p) {
    var sale = saleState(st, p); if (sale) sale.source = "sale";
    var code = codeDiscountItem(st, p);
    if (code && code.stackable) return code;
    if (sale && code) return code.off > sale.off ? code : sale;
    return code || sale;
  }
  function visibleBulk(st, now) {
    now = now || Date.now();
    return st.bulkPackages.filter(function (b) { return b.active && (!b.startsAt || now >= b.startsAt) && (!b.endsAt || now < b.endsAt); });
  }
  function bulkIds(st, b) { var ids = []; b.cats.forEach(function (cat) { ids = ids.concat(idsIn(st, cat)); }); return ids; }
  function ownedInfoInIds(st, ids) {
    var owned = [], rest = [], ownedSub = 0, restSub = 0;
    (ids || []).forEach(function (id) {
      var p = st.byId[id], price = p ? p.price : 0;
      if (isOwned(st, id)) { owned.push(id); ownedSub += price; } else { rest.push(id); restSub += price; }
    });
    return { ownedIds: owned, restIds: rest, ownedN: owned.length, restN: rest.length, ownedSub: ownedSub, restSub: restSub };
  }
  function packageComplete(st, ids) {
    if (!ids || !ids.length) return false;
    var any = false;
    for (var i = 0; i < ids.length; i++) { if (st.cart[ids[i]]) any = true; else if (!isOwned(st, ids[i])) return false; }
    return any;
  }
  function legacySet(st) { return st.byId[171] && st.byId[171].cat === "set" ? st.byId[171] : null; }
  function setAvailable(st) {
    if (st.setPackagesPaused) return false;
    var s = legacySet(st);
    return !!s && isActive(s) && s.components.every(function (id) { return isActive(st.byId[id]); });
  }
  function newSets(st) {
    /* 세트 패키지 일시중지 중에도 첫구매자용 패키지만 할인 패키지 탭에 보인다 */
    return st.products.filter(function (p) {
      return isSet(p) && p.id !== 171 && isActive(p) && (!st.setPackagesPaused || p.id === FIRST_BUYER_SET.id);
    });
  }

  var PACKAGE_GROUPS = [["preset", "프리셋"], ["nikon", "니콘 픽쳐컨트롤"], ["canon", "캐논 픽쳐스타일"]];
  function packageGroupKey(cats) {
    var c = (cats || []).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    if (c.length && c.every(function (x) { return x === "canon"; })) return "canon";
    if (c.length && c.every(function (x) { return x === "nikon"; })) return "nikon";
    return "preset";
  }
  function groupedDiscountPackages(st) {
    var items = visibleBulk(st).map(function (b) {
      return { kind: "bulk", item: b, group: packageGroupKey(b.cats), rate: b.rate || 0, name: b.name };
    });
    var sets = [];
    if (setAvailable(st)) sets.push(legacySet(st));
    sets = sets.concat(newSets(st));
    sets.forEach(function (p) {
      var cats = (p.components || []).map(function (id) { return st.byId[id] && st.byId[id].cat; });
      items.push({ kind: "set", item: p, group: packageGroupKey(cats), rate: p.setRate || 0, name: p.name });
    });
    var order = { preset: 0, nikon: 1, canon: 2 };
    return items.sort(function (a, b) {
      return order[a.group] - order[b.group] || b.rate - a.rate || String(a.name).localeCompare(String(b.name), "ko");
    });
  }
  function selectedBulk(st) {
    var candidates = visibleBulk(st).filter(function (b) { return packageComplete(st, bulkIds(st, b)); });
    function best(scope) {
      var list = candidates.filter(function (b) { return b.scope === scope; });
      if (!list.length) return null;
      var preferred = list.filter(function (b) { return st.preferredBulk[b.id]; });
      var pool = preferred.length ? preferred : list;
      return pool.slice().sort(function (a, b) { return (b.rate - a.rate) || (a.order - b.order); })[0];
    }
    var selected = [], preset = best("special+season");
    var setAll = setAvailable(st) && packageComplete(st, legacySet(st).components);
    if (preset) selected.push(preset);
    else if (!setAll) ["special", "season"].forEach(function (scope) { var b = best(scope); if (b) selected.push(b); });
    ["canon", "nikon"].forEach(function (scope) { var b = best(scope); if (b) selected.push(b); });
    return selected.sort(function (a, b) { return a.order - b.order; });
  }
  function groupCoverage(st) {
    var selected = selectedBulk(st);
    function has(scope) { return selected.some(function (b) { return b.scope === scope; }); }
    var legacy = legacySet(st);
    return { selected: selected, bundleAll: has("special+season"),
      setAll: !!(legacy && setAvailable(st) && packageComplete(st, legacy.components)),
      specialAll: has("special"), seasonAll: has("season"), canonAll: has("canon"), nikonAll: has("nikon") };
  }
  function groupPersonalDiscount(subFull, groupDiscount, ownedSub, restSub) {
    if (!ownedSub || !(subFull > 0)) return groupDiscount;
    var priceFull = subFull - groupDiscount;
    var exclusion = Math.round(ownedSub * priceFull / subFull);
    return Math.max(0, restSub - Math.max(0, priceFull - exclusion));
  }
  function slotActive(st, cat, now) {
    now = now === undefined ? Date.now() : now;
    function one(cfg) { return !!(cfg && cfg.enabled && cfg.valid && now >= cfg.startsAt && now < cfg.endsAt); }
    if (cat) return one(st.slotCfgs[cat]);
    return Object.keys(st.slotCfgs).some(function (c) { return one(st.slotCfgs[c]); });
  }
  function slotEval(st, cov) {
    var out = { active: false, reason: "", categories: {}, covered: {}, freeIds: [], selectedIds: [], amount: 0, appliedCats: [], totalEntitled: 0, totalUnclaimed: 0 };
    var now = Date.now();
    var cats = ["season", "special", "canon", "nikon"];
    var activeCats = cats.filter(function (cat) { return slotActive(st, cat, now); });
    if (!activeCats.length) { out.reason = "disabled_or_expired"; return out; }
    out.active = true;
    cov = cov || groupCoverage(st);
    var blocked = {}, setCompCats = [];
    var legacy = legacySet(st);
    if (legacy && setAvailable(st) && packageComplete(st, legacy.components) && !cov.bundleAll)
      legacy.components.forEach(function (cid) { var c = st.byId[cid]; if (c) setCompCats.push(c.cat); });
    cartIds(st).forEach(function (id) {
      var p = st.byId[id];
      if (p && isSet(p)) (p.components || []).forEach(function (cid) { var c = st.byId[cid]; if (c) setCompCats.push(c.cat); });
    });
    setCompCats.forEach(function (cat) { if (!blocked[cat]) blocked[cat] = "set_conflict"; });
    var cartOrder = {}; cartIds(st).forEach(function (id, i) { cartOrder[id] = i; });
    var byCat = {};
    cartIds(st).forEach(function (id) {
      var p = st.byId[id];
      if (!p || !isActive(p) || isSet(p) || isFree(p) || p.cat === "bundle" || !(p.price > 0)) return;
      (byCat[p.cat] = byCat[p.cat] || []).push(p);
    });
    var candidateCats = activeCats.filter(function (cat) { return !!byCat[cat]; });
    if (!candidateCats.length) { out.reason = "no_target_items"; return out; }
    var combined = 0;
    candidateCats.forEach(function (cat) {
      var cfg = st.slotCfgs[cat], buy = cfg.buy, free = cfg.free;
      var items = byCat[cat].filter(function (p) { return !isOwned(st, p.id); });
      var total = items.length;
      var selected = items.filter(function (p) { return st.slotFreeIds.indexOf(p.id) >= 0; });
      var k = selected.length;
      while (k > 0 && k > Math.floor((total - k) / buy) * free) k--;
      var orderedSel = selected.slice().sort(function (a, b) { return (a.price - b.price) || ((cartOrder[a.id] || 0) - (cartOrder[b.id] || 0)); });
      var chosenFree = orderedSel.slice(0, k);
      var paidCount = total - k;
      var entitled = Math.floor(paidCount / buy) * free;
      var unclaimed = Math.max(0, entitled - k);
      var subtotalCat = items.reduce(function (s, p) { return s + p.price; }, 0);
      var gross = Math.max(0, Math.min(chosenFree.reduce(function (s, p) { return s + p.price; }, 0), subtotalCat));
      var bulkAmt = 0;
      cov.selected.forEach(function (b) {
        if (b.cats.indexOf(cat) < 0) return;
        var ids = bulkIds(st, b), subFull = ids.reduce(function (s, id) { return s + (st.byId[id] ? st.byId[id].price : 0); }, 0);
        var oi = ownedInfoInIds(st, ids);
        var discAmt = groupPersonalDiscount(subFull, Math.round(subFull * b.rate / 100), oi.ownedSub, oi.restSub);
        var catSub = ids.filter(function (id) { var p = st.byId[id]; return p && p.cat === cat && !isOwned(st, id); })
          .reduce(function (s, id) { return s + st.byId[id].price; }, 0);
        bulkAmt += oi.restSub > 0 ? Math.round(discAmt * catSub / oi.restSub) : 0;
      });
      var codeAmt = codeAmountFor(st, subtotalCat, [cat]);
      if (st.appliedCode && st.appliedCode.maxDiscountAmount) codeAmt = Math.min(codeAmt, st.appliedCode.maxDiscountAmount);
      var saleAmt = items.reduce(function (s, p) { var sale = saleState(st, p); return s + (sale ? sale.off : 0); }, 0);
      var info = { category: cat, total: total, paid_qty: paidCount, entitled_free: entitled, free_slots: entitled,
        applied_free_count: 0, unclaimed_free_slots: unclaimed, selected_free_count: selected.length,
        valid_selected_free_ids: chosenFree.map(function (p) { return p.id; }),
        amount: 0, gross_amount: gross, bulk_amount: bulkAmt, free_ids: [], code_amount: codeAmt,
        sale_amount: saleAmt, applied: false, reason: "", winner: "" };
      chosenFree.forEach(function (p) { if (out.selectedIds.indexOf(p.id) < 0) out.selectedIds.push(p.id); });
      out.totalEntitled += entitled; out.totalUnclaimed += unclaimed;
      /* tie priority (live): time sale > bulk > code > slot */
      if (blocked[cat]) { info.reason = blocked[cat]; info.winner = "set"; }
      else if (entitled <= 0 && k <= 0) info.reason = "below_threshold";
      else if (k <= 0 || gross <= 0) { info.reason = bulkAmt > 0 ? "bulk_wins" : "no_free_selected"; if (bulkAmt > 0) info.winner = "bulk"; }
      else if (saleAmt >= gross && saleAmt > 0) { info.reason = "time_sale_wins"; info.winner = "time_sale"; }
      else if (bulkAmt >= gross && bulkAmt > 0) { info.reason = bulkAmt === gross ? "bulk_wins_tie" : "bulk_wins"; info.winner = "bulk"; }
      else if (codeAmt >= gross && codeAmt > 0) { info.reason = "code_wins"; info.winner = "code"; }
      else {
        info.reason = bulkAmt > 0 ? "slot_wins" : "applied"; info.winner = "slot";
        info.applied = true; info.amount = gross; info.applied_free_count = k;
        info.free_ids = chosenFree.map(function (p) { return p.id; });
        items.forEach(function (p) { out.covered[p.id] = true; });
        out.appliedCats.push(cat); combined += gross;
        info.free_ids.forEach(function (id) { if (out.freeIds.indexOf(id) < 0) out.freeIds.push(id); });
      }
      out.categories[cat] = info;
    });
    out.amount = combined;
    out.reason = combined > 0 ? "applied" : (candidateCats.map(function (c) { return out.categories[c].reason; }).filter(Boolean)[0] || "");
    return out;
  }

  function totals(st) {
    var cov = groupCoverage(st);
    var slotInfo = slotEval(st, cov);
    var slotCovered = slotInfo.covered;
    var sub = 0, dItem = 0, itemN = 0, dCode = 0, codeN = 0;
    var ind = { special: 0, season: 0, canon: 0, nikon: 0, set: 0 };
    var candidates = [], cartSets = [];
    var coveredByGroup = {};
    cov.selected.forEach(function (b) { bulkIds(st, b).forEach(function (id) { coveredByGroup[id] = true; }); });
    var legacy = legacySet(st);
    if (cov.setAll && legacy) legacy.components.forEach(function (id) { coveredByGroup[id] = true; });
    cartIds(st).forEach(function (id) {
      var p = st.byId[id];
      sub += isSet(p) ? setPersonalOriginal(st, p) : p.price;
      if (isSet(p)) cartSets.push(p);
      if (slotCovered[p.id]) return;
      var sale = saleState(st, p);
      if (sale) {
        if (ind[p.cat] !== undefined) ind[p.cat] += sale.off;
        if (legacy && legacy.components.indexOf(p.id) >= 0) ind.set += sale.off;
      }
      if (coveredByGroup[p.id]) { if (sale) { dItem += sale.off; itemN++; } }
      else {
        var code = codeDiscountItem(st, p);
        var normalOff = code ? (code.stackable ? Math.max(code.baseOff, sale ? sale.off : 0) : code.off) : 0;
        if (code && normalOff > (sale ? sale.off : 0)) candidates.push({ kind: "item", p: p, price: p.price, amount: normalOff, fallback: sale ? sale.off : 0 });
        else if (code && code.stackable && sale) { dItem += sale.off; itemN++; }
        else if (sale) { dItem += sale.off; itemN++; }
      }
    });
    function groupInfo(subTotal, bundleAmt, indAmt, label, n, cats) {
      var codeAmt = codeAmountFor(st, subTotal, cats);
      var info = { kind: "group", label: label, n: n, price: subTotal, amount: 0,
        fallback: Math.max(0, bundleAmt - indAmt), extra: Math.max(0, bundleAmt - indAmt),
        codeWins: false, codeAlloc: 0, indAmt: indAmt, bundleAmt: bundleAmt };
      if (codeAmt > bundleAmt && codeAmt > indAmt) { info.amount = codeAmt - indAmt; candidates.push(info); }
      return info;
    }
    var bulkDiscs = cov.selected.map(function (b) {
      var ids = bulkIds(st, b);
      var subFull = ids.reduce(function (s, id) { return s + (st.byId[id] ? st.byId[id].price : 0); }, 0);
      var oi = ownedInfoInIds(st, ids);
      var indAmt = b.cats.reduce(function (s, cat) { return s + (ind[cat] || 0); }, 0);
      var info = groupInfo(oi.restSub,
        groupPersonalDiscount(subFull, Math.round(subFull * b.rate / 100), oi.ownedSub, oi.restSub),
        indAmt, b.name, oi.restN, b.cats.slice());
      info.id = b.id; info.name = b.name; info.scope = b.scope; info.cats = b.cats.slice();
      info.scopeLabel = BULK_SCOPE_LABEL[b.scope]; info.ids = ids; info.cartIds = oi.restIds;
      info.sub = oi.restSub; info.fullSub = subFull; info.rate = b.rate; info.ownedN = oi.ownedN;
      return info;
    });
    var gSet = null;
    if (cov.setAll && !cov.bundleAll && legacy) {
      var legacyIds = legacy.components.filter(function (id) { return st.cart[id]; });
      var legacySub = legacyIds.reduce(function (s, id) { return s + st.byId[id].price; }, 0);
      var legacyOi = ownedInfoInIds(st, legacy.components);
      var legacyFull = legacy.components.reduce(function (s, id) { return s + (st.byId[id] ? st.byId[id].price : 0); }, 0);
      var legacyDisc = groupPersonalDiscount(legacyFull, Math.round(legacyFull * (legacy.setRate || 30) / 100), legacyOi.ownedSub, legacyOi.restSub);
      gSet = groupInfo(legacyOi.restSub, legacyDisc, ind.set, legacy.name, legacyOi.restN, ["special", "season"]);
      gSet.id = "legacy-set"; gSet.name = legacy.name; gSet.rate = legacy.setRate || 30; gSet.sub = legacyOi.restSub; gSet.ownedN = legacyOi.ownedN;
      gSet.ids = legacy.components.slice(); gSet.cartIds = legacyIds.slice(); gSet.scopeLabel = "스페셜+시즌 프리셋";
    }
    var setDiscs = cartSets.map(function (p) {
      var amt = setPersonalAmount(st, p);
      var codeAmt = 0;
      if (st.appliedCode && codeAppliesToSet(st, p)) {
        var pct = effectiveCodePercent(st), o = setPersonalOriginal(st, p);
        if (pct > 0 && o > 0) codeAmt = o - Math.round(o * (100 - pct) / 100);
      }
      var info = { kind: "group", setId: p.id, label: p.name, name: p.name, n: 1,
        price: setPersonalOriginal(st, p), original: setPersonalOriginal(st, p),
        rate: p.setRate, ownedN: setOwnedInfo(st, p).ownedN,
        amount: 0, fallback: amt, extra: amt, codeWins: false, codeAlloc: 0 };
      if (codeAmt > amt) { info.amount = codeAmt; candidates.push(info); }
      return info;
    });
    candidates.sort(function (a, b) { return (b.price - a.price) || (b.amount - a.amount); });
    var remainCap = (st.appliedCode && st.appliedCode.maxDiscountAmount) ? st.appliedCode.maxDiscountAmount : Infinity;
    var codeAlloc = {}, codeGroups = [], codeCapped = false;
    candidates.forEach(function (c) {
      var alloc = Math.min(c.amount, remainCap);
      if (c.stackable) {
        if (alloc < c.amount) codeCapped = true;
        if (c.kind === "item" && c.baseOff > 0) { dItem += c.baseOff; itemN++; }
        if (alloc > 0) {
          remainCap -= alloc; dCode += alloc;
          if (c.kind === "item") { codeAlloc[c.p.id] = (c.baseOff || 0) + alloc; codeN++; }
          else { c.codeWins = true; c.codeAlloc = alloc; if (c.setId) codeAlloc[c.setId] = (c.baseOff || 0) + alloc; codeGroups.push(c.label); codeN += c.n; }
        }
        return;
      }
      if (alloc <= c.fallback) {
        if (alloc < c.amount) codeCapped = true;
        if (c.kind === "item" && c.fallback > 0) { dItem += c.fallback; itemN++; }
        return;
      }
      if (alloc < c.amount) codeCapped = true;
      remainCap -= alloc; dCode += alloc;
      if (c.kind === "item") { codeAlloc[c.p.id] = alloc; codeN++; }
      else { c.codeWins = true; c.extra = 0; c.codeAlloc = alloc; if (c.setId) codeAlloc[c.setId] = alloc; codeGroups.push(c.label); codeN += c.n; }
    });
    bulkDiscs.forEach(function (info) { info.effPrice = info.sub - info.indAmt - info.extra - (info.codeWins ? info.codeAlloc : 0); });
    if (gSet) gSet.effPrice = gSet.sub - gSet.indAmt - gSet.extra - (gSet.codeWins ? gSet.codeAlloc : 0);
    setDiscs.forEach(function (info) { info.effPrice = info.original - info.extra - (info.codeWins ? info.codeAlloc : 0); });
    var overlapIds = [], dOverlap = 0;
    if (cartSets.length) {
      var compSet = {};
      cartSets.forEach(function (sp) { (sp.components || []).forEach(function (cid) { compSet[cid] = true; }); });
      cartIds(st).forEach(function (id) {
        var p = st.byId[id];
        if (!p || isSet(p) || !compSet[id] || p.price <= 0) return;
        var sale = saleState(st, p);
        var net = p.price - Math.max(sale ? sale.off : 0, codeAlloc[id] || 0);
        if (net > 0) { overlapIds.push(id); dOverlap += net; }
      });
    }
    /* slot beat bulk in a category: remove that category's bulk share */
    slotInfo.appliedCats.forEach(function (cat) {
      var sinfo = slotInfo.categories[cat];
      if (!sinfo || !(sinfo.bulk_amount > 0)) return;
      bulkDiscs.forEach(function (info) {
        if (info.cats.indexOf(cat) < 0) return;
        var share = Math.min(info.extra, sinfo.bulk_amount);
        info.extra -= share; info.effPrice += share;
      });
    });
    var dBulk = bulkDiscs.reduce(function (s, i) { return s + i.extra; }, 0);
    var dSet = gSet ? gSet.extra : 0;
    var dNewSets = setDiscs.reduce(function (s, i) { return s + i.extra; }, 0);
    var disc = dItem + dCode + dBulk + dSet + dNewSets + dOverlap;
    if (sub - disc < 0) { dOverlap -= (disc - sub); disc = sub; }
    var dSlot = Math.max(0, Math.min(slotInfo.amount, sub - disc));
    disc += dSlot;
    /* 더하기 코드 (라이브 a5026a3): 단위별 최종 가격에서 추가 할인.
       무료 슬롯이 이긴 카테고리 품목·그 카테고리가 낀 일괄은 제외한다.
       (니콘 4종 3+1 + 더하기 10% = 30,000원, 서버 계산과 동일) */
    var dStack = 0;
    if (stackableCode(st)) {
      var stackUnits = [];
      bulkDiscs.forEach(function (info) {
        if (info.cats.some(function (cat) { return slotInfo.appliedCats.indexOf(cat) >= 0; })) return;
        var base = info.indAmt + info.extra + (info.codeWins ? info.codeAlloc : 0);
        var add = stackAmountFor(st, info.sub, base, info.cats);
        if (add > 0) stackUnits.push({ info: info, price: info.sub, amount: add });
      });
      if (gSet) {
        var gBase = ind.set + gSet.extra + (gSet.codeWins ? gSet.codeAlloc : 0);
        var gAdd = stackAmountFor(st, gSet.sub, gBase, ["special", "season"]);
        if (gAdd > 0) stackUnits.push({ info: gSet, price: gSet.sub, amount: gAdd });
      }
      setDiscs.forEach(function (info) {
        var sp = st.byId[info.setId];
        if (!sp || !codeAppliesToSet(st, sp, st.appliedStackCode)) return;
        var base = info.extra + (info.codeWins ? info.codeAlloc : 0);
        var add = stackAmountFor(st, info.original, base, null);
        if (add > 0) stackUnits.push({ info: info, price: info.original, amount: add });
      });
      cartIds(st).forEach(function (id) {
        var p = st.byId[id];
        if (!p || isSet(p) || p.cat === "bundle" || !(p.price > 0)) return;
        if (isFree(p) || slotCovered[p.id] || overlapIds.indexOf(id) >= 0) return;
        if (coveredByGroup[p.id]) return;
        if (!codeAppliesToCat(st, p.cat, st.appliedStackCode)) return;
        var sale = saleState(st, p);
        var base = codeAlloc[id] ? codeAlloc[id] : (sale ? sale.off : 0);
        var add = stackAmountFor(st, p.price, base, [p.cat]);
        if (add > 0) stackUnits.push({ p: p, price: p.price, base: base, amount: add });
      });
      stackUnits.sort(function (a, b) { return (b.price - a.price) || (b.amount - a.amount); });
      var stackRemain = st.appliedStackCode.maxDiscountAmount ? st.appliedStackCode.maxDiscountAmount : Infinity;
      stackUnits.forEach(function (u) {
        var alloc = Math.min(u.amount, stackRemain);
        if (!(alloc > 0)) return;
        stackRemain -= alloc; dStack += alloc;
        if (u.p) codeAlloc[u.p.id] = u.base + alloc;
        else if (u.info) { u.info.stackAlloc = alloc; u.info.effPrice -= alloc; }
      });
    }
    dStack = Math.max(0, Math.min(dStack, sub - disc));
    disc += dStack;
    return { sub: sub, disc: disc, total: sub - disc, dItem: dItem, itemN: itemN, dCode: dCode, codeN: codeN,
      codeAlloc: codeAlloc, codeGroups: codeGroups, codeCapped: codeCapped, dStack: dStack,
      codeMinOrderMet: !st.appliedCode || !st.appliedCode.minOrderAmount || cartSubtotal(st) >= st.appliedCode.minOrderAmount,
      codeMinItemsMet: !st.appliedCode || !st.appliedCode.minItems || codeTargetCount(st) >= st.appliedCode.minItems,
      bulkDiscs: bulkDiscs, setDiscs: setDiscs, gSet: gSet, dBulk: dBulk, dSet: dSet, dNewSets: dNewSets,
      dSlot: dSlot, slotInfo: slotInfo, slotIds: slotInfo.freeIds.slice(), slotSelectedIds: slotInfo.selectedIds.slice(),
      dOverlap: dOverlap, overlapIds: overlapIds, bundleAll: cov.bundleAll, setAll: cov.setAll,
      n: cartIds(st).length, ownedN: Object.keys(st.ownedIds).length };
  }

  /* Cart display grouping: a complete package is ONE line; its presets are
     listed only when the buyer expands 목록 확인. Singles stay individual. */
  function cartGroups(st, t) {
    t = t || totals(st);
    var covered = {}, packages = [];
    function pushPkg(key, kind, info, cids, listIds) {
      if (!cids.length) return;
      cids.forEach(function (id) { covered[id] = true; });
      packages.push({ key: key, kind: kind, bulkId: info.id || null, setId: info.setId || null,
        name: info.name, n: kind === "set" ? listIds.length : cids.length,
        ids: listIds, cartIds: cids, sub: info.sub != null ? info.sub : info.original,
        effPrice: info.effPrice, rate: info.rate, ownedN: info.ownedN || 0,
        scopeLabel: info.scopeLabel || "", coverId: cids[0] });
    }
    t.bulkDiscs.forEach(function (info) {
      var cids = (info.cartIds || []).filter(function (id) { return st.cart[id]; });
      pushPkg("bulk:" + info.id, "bulk", info, cids, cids);
    });
    if (t.gSet) {
      var gcids = (t.gSet.cartIds || []).filter(function (id) { return st.cart[id]; });
      pushPkg("bulk:legacy-set", "legacy", t.gSet, gcids, gcids);
    }
    cartIds(st).forEach(function (id) {
      var p = st.byId[id];
      if (!p || !isSet(p)) return;
      var sd = t.setDiscs.filter(function (i) { return i.setId === id; })[0] || {};
      pushPkg("set:" + id, "set", { setId: id, name: p.name, original: sd.original, effPrice: sd.effPrice,
        rate: p.setRate, ownedN: sd.ownedN || 0 }, [id], (p.components || []).slice());
    });
    var singles = cartIds(st).filter(function (id) { return !covered[id]; });
    return { packages: packages, singles: singles };
  }
  function isFreeOrder(st, t) { return t.n > 0 && t.total === 0; }

  /* ---------- cart operations ---------- */
  function addToCart(st, id) {
    var p = st.byId[id]; if (!p || !isActive(p)) return { ok: false, reason: "inactive" };
    if (p.cat === "bundle") return { ok: false, reason: "bundle_only" };
    if (isOwned(st, id) && !isSet(p)) return { ok: false, reason: "owned" };
    if (isSet(p) && setOwnedInfo(st, p).ownedN >= (p.components || []).length && p.components.length) return { ok: false, reason: "owned" };
    st.cart[id] = true;
    return { ok: true };
  }
  function removeFromCart(st, id) {
    delete st.cart[id];
    st.slotFreeIds = st.slotFreeIds.filter(function (x) { return x !== id; });
  }
  function addBulk(st, bulkId) {
    var b = visibleBulk(st).filter(function (x) { return x.id === bulkId; })[0];
    if (!b) return { ok: false, reason: "inactive" };
    var oi = ownedInfoInIds(st, bulkIds(st, b));
    oi.restIds.forEach(function (id) { st.cart[id] = true; });
    if (oi.restN) st.preferredBulk[b.id] = true;
    return { ok: true, added: oi.restN, ownedExcluded: oi.ownedN };
  }
  function removeBulk(st, bulkId) {
    var b = st.bulkPackages.filter(function (x) { return x.id === bulkId; })[0];
    if (!b) return;
    bulkIds(st, b).forEach(function (id) { removeFromCart(st, id); });
    delete st.preferredBulk[bulkId];
  }
  function toggleSlotFree(st, id) {
    var i = st.slotFreeIds.indexOf(id);
    if (i >= 0) st.slotFreeIds.splice(i, 1); else st.slotFreeIds.push(id);
  }
  function applyOwned(st, ids, name, email) {
    var next = {};
    (ids || []).forEach(function (id) { var n = Number(id); if (isFinite(n) && Math.floor(n) === n && n > 0) next[n] = true; });
    st.ownedIds = next; st.ownedLookupName = name || ""; st.ownedLookupEmail = email || "";
    var removed = 0;
    cartIds(st).forEach(function (id) {
      var p = st.byId[id];
      if (isOwned(st, id) || (p && isSet(p) && setOwnedInfo(st, p).ownedN >= (p.components || []).length && p.components.length)) {
        removeFromCart(st, id); removed++;
      }
    });
    return { ownedN: Object.keys(next).length, removed: removed };
  }

  /* ---------- order payload + submit decision (live rules) ---------- */
  function displayCodePercent(st, code) {
    code = code || st.appliedCode;
    var pct = effectiveCodePercent(st, code);
    return pct > 0 ? pct : (code ? code.percent || 0 : 0);
  }
  function codeScopeLabel(st) {
    if (!st.appliedCode) return "";
    return (st.appliedCode.scope || []).map(function (s) { return CODE_SCOPE_LABEL[s] || s; }).join("·");
  }
  function orderLines(st, t) {
    var lines = [], covered = {};
    cartIds(st).map(function (id) { return st.byId[id]; }).filter(isFree).forEach(function (p) {
      covered[p.id] = true; lines.push("- [무료배포] " + p.name + " — 0원" + (p.fix > 0 ? " (fix " + p.fix + "종 포함)" : ""));
    });
    t.bulkDiscs.forEach(function (info) {
      lines.push("- [할인 패키지] " + info.name + " — " + info.n + "종 (구성 범위: " + info.scopeLabel + " 전체 · 정상가 " + won(info.sub) +
        " · " + (info.codeWins ? "할인코드 " + st.appliedCode.code + " " + rateLabel(displayCodePercent(st)) + "% 할인" : rateLabel(info.rate) + "% 할인") +
        (info.ownedN ? " · 이미 구매한 " + info.ownedN + "종 제외" : "") + " · 할인 가격 " + won(info.effPrice) + ")");
      if (info.scope === "special+season") lines.push("- 일괄 구매자 전용 프리셋 (무료 포함)");
      info.ids.forEach(function (id) { covered[id] = true; });
    });
    if (t.gSet && !t.bundleAll) {
      lines.push("- " + t.gSet.name + " " + t.gSet.n + "종 (정상가 " + won(t.gSet.sub) + " · " +
        (t.gSet.codeWins ? "할인코드 " + st.appliedCode.code + " " + rateLabel(displayCodePercent(st)) + "% 할인 세트" : rateLabel(t.gSet.rate) + "% 할인 세트") +
        (t.gSet.ownedN ? " · 이미 구매한 " + t.gSet.ownedN + "종 제외" : "") + ")");
      legacySet(st).components.forEach(function (id) { covered[id] = true; });
    }
    cartIds(st).map(function (id) { return st.byId[id]; })
      .filter(function (p) { return p && !covered[p.id]; })
      .sort(function (a, b) { return st.products.indexOf(a) - st.products.indexOf(b); })
      .forEach(function (p) {
        var alloc = t.codeAlloc[p.id] || 0;
        var sale = saleState(st, p);
        var off = t.slotIds.indexOf(p.id) >= 0 ? p.price : Math.max(alloc, sale ? sale.off : 0);
        var priceText = off > 0 ? won(p.price - off) + " (정상가 " + won(p.price) + ")" : won(p.price);
        if (isSet(p)) {
          var sd = t.setDiscs.filter(function (i) { return i.setId === p.id; })[0];
          lines.push("- [" + CAT_LABEL[p.cat] + "] " + p.name + " — " + (sd ? won(sd.effPrice) + " (정상가 " + won(sd.original) + ")" : priceText));
          (p.componentNames || []).forEach(function (name, i) {
            var cid = (p.components || [])[i];
            lines.push("  · 구성: " + name + (cid && isOwned(st, cid) ? " (구매함·제외)" : ""));
          });
        } else {
          lines.push("- [" + (CAT_LABEL[p.cat] || p.cat) + "] " + p.name + " — " + priceText + (p.fix > 0 ? " (fix " + p.fix + "종 포함)" : ""));
        }
      });
    return lines;
  }
  function buildOrder(st, form, attribution, orderRef) {
    var t = totals(st), freeOrder = isFreeOrder(st, t);
    var email = String(form.email || "").trim();
    var dep = freeOrder ? "무료배포" : String(form.depositor || "").trim();
    var memo = freeOrder ? "" : String(form.memo || "").trim();
    var out = ["안녕하세요, 프리셋 주문합니다.", "", "[주문 상품]"].concat(orderLines(st, t));
    out.push("", "상품 합계: " + won(t.sub));
    if (t.dItem) out.push("개별 할인 (" + t.itemN + "종): −" + won(t.dItem));
    if (st.appliedCode && st.appliedCode.percent === 0 && !(st.appliedCode.tiers || []).length)
      out.push("할인코드 " + st.appliedCode.code + (st.appliedCode.revealFree ? " (무료 프리셋 공개)" : ""));
    else if (st.appliedCode) out.push("할인코드 " + st.appliedCode.code + " (" +
      (st.appliedCode.revealFree ? "무료 프리셋 공개 · " : "") + rateLabel(displayCodePercent(st)) + "% 할인" +
      " · 적용 범위: " + (codeScopeLabel(st) || "없음") +
      (t.codeGroups.length ? " · " + t.codeGroups.join(", ") : "") +
      (t.codeCapped ? " · 최대 할인 금액 적용" : "") + "): −" + won(t.dCode) +
      (t.dCode ? "" : (!t.codeMinOrderMet ? " (" + won(st.appliedCode.minOrderAmount) + " 이상 주문 시 사용 가능해 코드 할인은 적용되지 않음)"
        : !t.codeMinItemsMet ? " (" + st.appliedCode.minItems + "개 이상 구매 시 사용 가능해 코드 할인은 적용되지 않음)"
        : " (적용 범위를 벗어났거나 더 큰 기존 할인이 적용되어 코드 할인은 적용되지 않음)")));
    t.bulkDiscs.forEach(function (info) { if (info.extra > 0) out.push(info.name + " (" + info.n + "종 · " + info.scopeLabel + ") " + rateLabel(info.rate) + "% 할인: −" + won(info.extra)); });
    if (t.gSet && t.gSet.extra > 0) out.push(t.gSet.name + " " + rateLabel(t.gSet.rate) + "% 할인: −" + won(t.gSet.extra));
    t.setDiscs.forEach(function (info) { if (info.extra > 0) out.push(info.name + " " + rateLabel(info.rate) + "% 할인" + (info.ownedN ? " (이미 구매한 " + info.ownedN + "종 제외)" : "") + ": −" + won(info.extra)); });
    if (st.appliedStackCode) out.push("기존 구매자 더하기 코드 " + st.appliedStackCode.code + " (최종 가격 " + rateLabel(displayCodePercent(st, st.appliedStackCode)) + "% 추가 할인)" + (t.dStack > 0 ? ": −" + won(t.dStack) : ""));
    if (t.dSlot) out.push("무료 슬롯 할인 (" + t.slotIds.length + "종 무료): −" + won(t.dSlot));
    if (t.dOverlap) out.push("중복 구성 추가 할인 (" + t.overlapIds.length + "종 패키지에 포함): −" + won(t.dOverlap));
    out.push("입금 금액: " + won(t.total));
    if (!freeOrder) out.push("입금 계좌: " + BANK);
    out.push("입금자명: " + dep, "파일 받을 이메일: " + email);
    if (memo) out.push("메모: " + memo);
    out.push("", freeOrder ? "위 이메일로 파일 발송 부탁드립니다. 감사합니다." : "입금 확인 후 위 이메일로 파일 부탁드립니다. 감사합니다.");
    var subject = "[프리셋 주문] " + dep + "님 · " + t.n + "종 · " + won(t.total);
    var payload = { _subject: subject, _replyto: email, _template: "table",
      "입금자명": dep, "파일 받을 이메일": email, "입금 금액": won(t.total), "주문 내용": out.join("\n") };
    if (st.appliedCode) payload["할인코드"] = (st.appliedCode.percent === 0 && !(st.appliedCode.tiers || []).length)
      ? st.appliedCode.code + (st.appliedCode.revealFree ? " (무료 프리셋 공개)" : "")
      : st.appliedCode.code + " (" + (st.appliedCode.revealFree ? "무료 프리셋 공개 · " : "") +
        rateLabel(displayCodePercent(st)) + "% 할인 · 적용 범위: " + (codeScopeLabel(st) || "없음") +
        (t.codeCapped ? " · 최대 할인 금액 적용" : "") + " · −" + won(t.dCode) + ")";
    payload["주문 식별번호"] = orderRef;
    if (st.ownedLookupName) payload["ownedLookupName"] = st.ownedLookupName;
    attribution = attribution || {};
    payload["utm_source"] = attribution.utm_source || "(없음)";
    payload["utm_medium"] = attribution.utm_medium || "(없음)";
    payload["utm_content"] = attribution.utm_content || "(없음)";
    payload["referrer"] = attribution.referrer || "(없음)";
    var relayBody = {
      order_ref: orderRef, depositor: dep, email: email,
      items: cartIds(st).map(function (id) { return { id: id, quantity: 1 }; }),
      amount: t.total,
      discount_code: st.appliedCode ? st.appliedCode.code : (st.appliedStackCode ? st.appliedStackCode.code : null),
      stack_discount_code: st.appliedStackCode ? st.appliedStackCode.code : null,
      discount_codes: [st.appliedCode && st.appliedCode.code, st.appliedStackCode && st.appliedStackCode.code].filter(Boolean),
      ownedLookupName: st.ownedLookupName || "",
      slot_free_ids: t.slotSelectedIds || t.slotIds || [],
      slot_discount: (function () { var o = {}; ["season", "special", "canon", "nikon"].forEach(function (c) { var cfg = st.slotCfgs[c]; o[c] = cfg ? { enabled: !!cfg.enabled, buy: cfg.buy, free: cfg.free } : null; }); return o; })(),
      memo: memo,
      utm: { source: attribution.utm_source || "", medium: attribution.utm_medium || "", content: attribution.utm_content || "" }
    };
    return { totals: t, freeOrder: freeOrder, email: email, depositor: dep, subject: subject, payload: payload, relayBody: relayBody, orderRef: orderRef };
  }
  function serverRejectMessage(err) {
    if (!err || (err.status !== 400 && err.status !== 422)) return "";
    var code = String(err.code || "").toLowerCase(), raw = "";
    try { raw = JSON.stringify(err.data || {}).toLowerCase(); } catch (e) {}
    function has(w) { return code.indexOf(w) !== -1 || raw.indexOf(w) !== -1; }
    if (has("existing_buyer_required")) return "기존 구매자 전용 할인코드예요. 기존 구매 내역 조회에서 이름과 메일을 먼저 확인한 뒤 다시 시도해주세요.";
    if (has("already_owned")) return "이미 구매하신 프리셋이 장바구니에 있어요. 해당 프리셋을 빼고 다시 시도해주세요.";
    if (has("owned_excluded")) return "구매 내역 확인 이름과 입금자명이 일치해야 해요. 입금자명과 장바구니를 확인하고 다시 시도해주세요.";
    if (has("amount") || has("price") || has("total")) return "주문 금액이 현재 가격과 달라요. 페이지를 새로고침한 뒤 장바구니 금액을 확인하고 다시 시도해주세요.";
    if (has("slot")) return "무료 슬롯 선택을 확인하고 다시 시도해주세요.";
    if (has("code") || has("coupon") || has("discount")) return "할인코드를 적용할 수 없어요. 코드를 확인하거나 해제하고 다시 시도해주세요.";
    if (has("item") || has("product")) return "주문할 수 없는 상품이 장바구니에 있어요. 장바구니를 확인하고 다시 시도해주세요.";
    if (has("email") || has("depositor") || has("name")) return "입금자명과 이메일 주소를 확인하고 다시 시도해주세요.";
    return "주문 내용을 확인하고 다시 시도해주세요. 계속 안 되면 페이지를 새로고침해주세요.";
  }
  /* fallback only on network/timeout/5xx/404 — never on 400/422 (live rule) */
  function fallbackDecision(err) {
    if (!err) return "none";
    if (err.status === 400 || err.status === 422) return "stop";
    if (!err.status) return "fallback"; /* network / abort timeout */
    if (err.status === 404 || err.status >= 500) return "fallback";
    return "stop";
  }
  function validateOrder(st, form) {
    var t = totals(st);
    var email = String(form.email || "").trim(), dep = String(form.depositor || "").trim();
    if (!t.n) return { ok: false, field: null, message: "장바구니에 프리셋 담기 필요" };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, field: "email", message: "파일 받을 이메일 주소 확인 필요" };
    if (!isFreeOrder(st, t) && !dep) return { ok: false, field: "depositor", message: "입금자명 입력 필요" };
    if (st.ownedLookupName && !isFreeOrder(st, t) && dep !== st.ownedLookupName)
      return { ok: false, field: "depositor", message: "구매 내역 확인 이름과 입금자명이 일치해야 해요." };
    return { ok: true, totals: t };
  }
  function guideCatalogPage(p) {
    if (!p) return 0;
    if (p.cat === "special" && p.id >= 1 && p.id <= 10) return 75 + Math.floor((p.id - 1) / 2);
    if (p.cat === "bundle" && p.id >= 141 && p.id <= 146) return ({ 141: 81, 142: 81, 143: 83, 144: 83, 145: 84, 146: 84 })[p.id] || 0;
    if (p.cat === "season" && p.id >= 11 && p.id <= 140) return 8 + Math.floor((p.id - 11) / 2);
    if (p.cat === "season" && p.id === 180) return 73;
    return 0;
  }
  function badges(st, p, now) {
    now = now || Date.now();
    var b = [];
    if (isSet(p)) {
      var info = setOwnedInfo(st, p);
      if (info.ownedN >= (p.components || []).length && p.components.length) b.push({ text: "구매함", kind: "owned" });
      else if (info.ownedN) b.push({ text: "구매함 " + info.ownedN + "종 제외", kind: "owned" });
      if (p.setRate > 0) b.push({ text: "세트 " + rateLabel(p.setRate) + "% 할인", kind: "deal" });
      return b;
    }
    if (isOwned(st, p.id)) b.push({ text: "구매함", kind: "owned" });
    if (p.manual && p.createdAt >= NEW_BADGE_FROM && now - p.createdAt < 30 * 24 * 60 * 60 * 1000 && p.cat !== "free" && p.cat !== "bundle")
      b.push({ text: "신제품", kind: "new" });
    if (isFree(p)) b.push({ text: "무료", kind: "free" });
    if (p.recentRank && p.recentRank <= 3) b.push({ text: "최근 인기 " + p.recentRank + "위", kind: "hot" });
    if (p.alltimeRank && p.alltimeRank <= 5) b.push({ text: "역대판매 " + p.alltimeRank + "위", kind: "alltime" });
    if (slotActive(st, p.cat, now) && p.price > 0 && p.cat !== "bundle") {
      var cfg = st.slotCfgs[p.cat];
      b.push({ text: cfg.buy + "+" + cfg.free + " 진행중", kind: "slot" });
    }
    var eff = effDiscount(st, p);
    if (eff && eff.source === "code") b.push({ text: "할인코드 " + rateLabel(eff.rate) + "% 할인", kind: "deal" });
    else if (eff) b.push({ text: (eff.timed ? "타임세일 " : "") + rateLabel(eff.rate) + "% 할인", kind: "deal" });
    if (p.cat === "bundle") b.push({ text: "일괄 구매 시 무료", kind: "free" });
    /* 가이드북은 전부 포함이라 배지 생략. 정보 배지는 fix 개수와 순위만 */
    if (p.fix > 0) b.push({ text: "fix " + p.fix + "종 무료", kind: "fix" });
    return b;
  }
  function parseDeepLinks(search) {
    var q = new URLSearchParams(search || "");
    var genre = q.get("genre") || "";
    if (genre === "풍경") genre = "일상";
    var sit = q.get("situation") || "";
    var sitObj = SITUATIONS.filter(function (s) { return s.key === sit || s.label === sit; })[0];
    return {
      cat: q.get("cat") || "", genre: GENRES.indexOf(genre) >= 0 ? genre : "전체",
      situation: sitObj ? sitObj.key : "", code: q.get("code") || "", bulk: q.get("bulk") || "",
      muse: q.get("muse") === "1"
    };
  }
  function resolveBulkLink(st, want) {
    if (!want) return null;
    var visible = visibleBulk(st);
    var b = visible.filter(function (x) { return x.id === want; })[0];
    if (b) return b;
    var exact = st.bulkPackages.filter(function (x) { return x.id === want; })[0];
    var scope = exact ? exact.scope : ({ "preset-all": "special+season", "preset": "special+season", "special-all": "special", "season-all": "season", "canon-all": "canon", "nikon-all": "nikon" })[want] || "";
    if (!scope) return null;
    return visible.filter(function (x) { return x.scope === scope; })
      .sort(function (a, c) { return (c.rate - a.rate) || (a.order - c.order); })[0] || null;
  }

  var api = { CAT_LABEL: CAT_LABEL, TABS: TABS, won: won, esc: esc, createState: createState,
    visibleProducts: visibleProducts, productMatchesQuery: productMatchesQuery, totals: totals,
    slotEval: slotEval, slotActive: slotActive, visibleBulk: visibleBulk, groupedDiscountPackages: groupedDiscountPackages, packageGroupKey: packageGroupKey, PACKAGE_GROUPS: PACKAGE_GROUPS, bulkIds: bulkIds,
    addToCart: addToCart, removeFromCart: removeFromCart, addBulk: addBulk, removeBulk: removeBulk,
    toggleSlotFree: toggleSlotFree, applyOwned: applyOwned, isOwned: isOwned, cartIds: cartIds,
    extractCodes: extractCodes, codeEntryOf: codeEntryOf, isValidCodeEntry: isValidCodeEntry,
    decryptValidCode: decryptValidCode, codeFailMessage: codeFailMessage, normalizeCode: normalizeCode,
    effectiveCodePercent: effectiveCodePercent, effDiscount: effDiscount, saleState: saleState,
    buildOrder: buildOrder, validateOrder: validateOrder, fallbackDecision: fallbackDecision,
    serverRejectMessage: serverRejectMessage, nameHtml: nameHtml, badges: badges, guideCatalogPage: guideCatalogPage,
    parseDeepLinks: parseDeepLinks, resolveBulkLink: resolveBulkLink, sellable: sellable,
    newSets: newSets, setAvailable: setAvailable, legacySet: legacySet, ownedInfoInIds: ownedInfoInIds,
    cartGroups: cartGroups, setPersonalPrice: setPersonalPrice, setPersonalOriginal: setPersonalOriginal, isFreeOrder: isFreeOrder };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  global.SunFilm = api;

  /* ================= browser UI ================= */
  var $ = function (id) { return document.getElementById(id); };
  var st = null, activeCat = "all", query = "", genre = "전체", situation = "", sortPopular = false;
  var detailId = null, orderSending = false, orderDone = false, lastTotalShown = 0;
  var expandedPackages = {}; /* package key -> 목록 확인 펼침 여부 (기본 접힘) */
  var attribution = { utm_source: "", utm_medium: "", utm_content: "", referrer: "" };
  try {
    var qp = new URLSearchParams(location.search);
    attribution.utm_source = String(qp.get("utm_source") || "").slice(0, 200);
    attribution.utm_medium = String(qp.get("utm_medium") || "").slice(0, 200);
    attribution.utm_content = String(qp.get("utm_content") || "").slice(0, 200);
    attribution.referrer = String(document.referrer || "").slice(0, 500);
  } catch (e) {}
  function gaEvent(name, params) {
    try { if (typeof global.gtag === "function" && !global.__sunfilmOwner && !global.__sunfilmPreview) { params.currency = "KRW"; global.gtag("event", name, params); } } catch (e) {}
  }
  /* GA4 item builder restored from a5026a3 (view_cart 등 금액 배분용). */
  function gaBasePrice(p) {
    if (isSet(p)) return setPersonalOriginal(st, p);
    return Math.max(0, Math.round(Number(p.price) || 0));
  }
  function gaDisplayPrice(p) {
    if (isSet(p)) return Math.max(0, Math.round(Number(setPersonalPrice(st, p)) || 0));
    var eff = effDiscount(st, p);
    return Math.max(0, Math.round(Number(eff ? eff.price : p.price) || 0));
  }
  function gaItems(ids, targetTotal) {
    var products = ids.map(function (id) { return st.byId[id]; }).filter(Boolean);
    var bases = products.map(gaBasePrice);
    var nets;
    if (typeof targetTotal === "number" && isFinite(targetTotal) && targetTotal >= 0) {
      var target = Math.round(targetTotal);
      var sumBase = bases.reduce(function (sum, base) { return sum + base; }, 0);
      if (!products.length) {
        nets = [];
      } else if (sumBase > 0) {
        var raw = bases.map(function (base) { return base * target / sumBase; });
        nets = raw.map(function (v) { return Math.floor(v); });
        var remain = target - nets.reduce(function (sum, v) { return sum + v; }, 0);
        var order = raw.map(function (v, i) { return i; }).sort(function (a, b) {
          return (raw[b] - nets[b]) - (raw[a] - nets[a]);
        });
        for (var i = 0; i < remain && i < order.length; i++) nets[order[i]] += 1;
      } else {
        nets = bases.map(function (base, i) { return i === bases.length - 1 ? target : 0; });
      }
    } else {
      nets = products.map(gaDisplayPrice);
    }
    return products.map(function (p, i) {
      var item = { item_id: String(p.id), item_name: p.name,
        item_category: CAT_LABEL[p.cat] || p.cat || "",
        price: Math.max(0, nets[i]), quantity: 1 };
      var discount = bases[i] - nets[i];
      if (discount > 0) item.discount = discount;
      return item;
    });
  }
  function toast(msg) {
    var el = $("toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }
  function thumbSrc(p) { var im = p.img || ""; if (/assets\/thumbs\/\d+\.jpg/.test(im)) im = ""; return im || ("https://ahr011.github.io/assets/thumbs2/" + p.id + ".svg"); }
  function priceHtml(p) {
    if (isFree(p)) return '<b class="now">무료</b>';
    if (p.cat === "bundle") return '<span class="dim">일괄 구매 시 무료 포함</span>';
    if (isSet(p)) {
      var o = setPersonalOriginal(st, p), price = setPersonalPrice(st, p);
      return (o > price ? '<s class="was">' + won(o) + '</s> ' : "") + '<b class="now">' + won(price) + "</b>";
    }
    var eff = effDiscount(st, p);
    if (eff) return '<s class="was">' + won(p.price) + '</s> <b class="now">' + won(eff.price) + "</b>";
    return '<b class="now">' + won(p.price) + "</b>";
  }
  function badgesHtml(p, reserveEmpty) {
    var b = badges(st, p); /* 카드도 상세와 같은 배지: 순위·fix 개수·신제품·슬롯·구매함·할인 (가이드북 포함 생략) */
    if (!b.length) return reserveEmpty ? '<span class="badges" aria-hidden="true"></span>' : "";
    return '<span class="badges">' + b.map(function (x) { return '<span class="badge ' + x.kind + '">' + esc(x.text) + "</span>"; }).join("") + "</span>";
  }
  function addBtnHtml(p) {
    if (p.cat === "bundle") return "";
    var inCart = !!st.cart[p.id], owned = isOwned(st, p.id) && !isSet(p);
    var label = owned && !inCart ? "구매함" : inCart ? "담음 ✓" : "담기";
    return '<button type="button" class="addbtn' + (inCart ? " added" : "") + '" data-add="' + p.id + '"' +
      (owned && !inCart ? " disabled" : "") + ' aria-pressed="' + inCart + '" aria-label="' + esc(p.name) + " " + label + '">' + label + "</button>";
  }
  function cardHtml(p) {
    return '<article class="card" data-card="' + p.id + '">' +
      '<button type="button" class="thumb" data-detail="' + p.id + '" aria-label="' + esc(p.name) + ' 상세 보기">' +
       '<span class="thumb-bg"></span>' +
      '<img src="' + thumbSrc(p) + '" alt="' + esc(p.name) + ' 샘플 사진" loading="lazy" decoding="async" width="400" height="300" onload="this.previousElementSibling.style.backgroundImage=\'url(\'+this.src+\')\'" onerror="this.style.opacity=0"></button>' +
      '<div class="card-in">' +
      '<h3><button type="button" class="titlebtn" data-detail="' + p.id + '">' + nameHtml(p.name) + "</button></h3>" + badgesHtml(p, true) +
      '<p class="meta">' + esc(CAT_LABEL[p.cat] || p.cat) + "</p>" +
      '<div class="row"><p class="price">' + priceHtml(p) + "</p>" + addBtnHtml(p) + "</div></div></article>";
  }
  function bulkPriceHtml(b) {
    var ids = bulkIds(st, b), oi = ownedInfoInIds(st, ids);
    var subFull = ids.reduce(function (sum, id) { return sum + (st.byId[id] ? st.byId[id].price : 0); }, 0);
    var disc = groupPersonalDiscount(subFull, Math.round(subFull * b.rate / 100), oi.ownedSub, oi.restSub);
    return '<s class="was">' + won(oi.restSub) + '</s> <b class="now">' + won(oi.restSub - disc) + "</b>";
  }
  function bulkCardHtml(b) {
    var ids = bulkIds(st, b), oi = ownedInfoInIds(st, ids);
    var subFull = ids.reduce(function (s, id) { return s + (st.byId[id] ? st.byId[id].price : 0); }, 0);
    var disc = groupPersonalDiscount(subFull, Math.round(subFull * b.rate / 100), oi.ownedSub, oi.restSub);
    var price = oi.restSub - disc;
    var inCart = packageComplete(st, ids);
    var pkgThumb = { season: "season", special: "special", "special+season": "preset-all", canon: "canon", nikon: "nikon" }[b.scope];
    var coverSrc = pkgThumb ? "assets/package-thumbs/" + pkgThumb + ".svg" : "";
    return '<article class="card bulkcard" data-bulkcard="' + esc(b.id) + '">' +
       '<div class="thumb static"><span class="thumb-bg"></span>' +
      (coverSrc ? '<img src="' + coverSrc + '" alt="' + esc(b.name) + ' 패키지 섬네일" loading="lazy" decoding="async" width="400" height="300" onload="this.previousElementSibling.style.backgroundImage=\'url(\'+this.src+\')\'">' : "") +
      "</div>" +
      '<div class="card-in"><h3>' + nameHtml(b.name) + "</h3>" +
      '<div class="badges"><span class="badge deal">' + rateLabel(b.rate) + '% 할인</span>' +
      (oi.ownedN ? '<span class="badge owned">구매함 ' + oi.ownedN + "종 제외</span>" : "") + "</div>" +
      '<p class="meta">' + esc(BULK_SCOPE_LABEL[b.scope]) + " " + oi.restN + "종" + (b.desc ? " · " + esc(b.desc) : "") + "</p>" +
      '<div class="row"><p class="price">' + bulkPriceHtml(b) + "</p>" +
      '<button type="button" class="addbtn' + (inCart ? " added" : "") + '" data-bulk="' + esc(b.id) + '" aria-pressed="' + inCart + '">' + (inCart ? "담음 ✓" : "담기") + "</button></div></div></article>";
  }
  function renderTabs() {
    var counts = { all: sellable(st).filter(function (p) { return !isSet(p); }).length,
      sets: visibleBulk(st).length + newSets(st).length + (setAvailable(st) ? 1 : 0) };
    ["special", "season", "canon", "nikon"].forEach(function (c) { counts[c] = idsIn(st, c).length; });
    var tabs = TABS.slice();
    var ownedN = st.ownedLookupName ? Object.keys(st.ownedIds).filter(function (id) { return st.byId[id] && !isSet(st.byId[id]); }).length : 0;
    if (ownedN > 0) tabs.push({ key: "owned", label: "구매함" });
    else if (activeCat === "owned") activeCat = "all";
    var wrap = $("tabs"), prev = wrap.querySelector(".tab-glide");
    var prevBox = prev ? { w: prev.offsetWidth, h: prev.offsetHeight,
      transform: window.getComputedStyle(prev).transform } : null;
    wrap.innerHTML = '<span class="tab-glide" aria-hidden="true"></span>' + tabs.map(function (t) {
      var extra = "";
      if (slotActive(st, t.key)) { var cfg = st.slotCfgs[t.key]; extra = " · " + cfg.buy + "+" + cfg.free + " 진행중"; }
      return '<button type="button" role="tab" data-cat="' + t.key + '" aria-selected="' + (activeCat === t.key) + '"' +
        ' class="tab' + (activeCat === t.key ? " on" : "") + '">' + esc(t.label) +
        (counts[t.key] != null ? '<span class="tab-count">' + counts[t.key] + "종</span>" : "") + esc(extra) + "</button>";
    }).join("");
    positionTabGlide(prevBox);
  }
  /* 선택 탭 뒤의 그라데이션 면이 이전 위치에서 새 위치로 미끄러져 이동 */
  function positionTabGlide(prevBox) {
    var wrap = $("tabs"); if (!wrap) return;
    var glide = wrap.querySelector(".tab-glide"), on = wrap.querySelector(".tab.on");
    if (!glide || !on) return;
    function place(x, y, w, h) {
      glide.style.width = w + "px"; glide.style.height = h + "px";
      glide.style.transform = "translate(" + x + "px," + y + "px)";
    }
    if (prevBox && prevBox.w) {
      glide.classList.add("no-anim");
      glide.style.width = prevBox.w + "px"; glide.style.height = prevBox.h + "px";
      glide.style.transform = prevBox.transform;
      void glide.offsetWidth; /* 이전 위치를 먼저 확정해야 전환이 걸린다 */
      glide.classList.remove("no-anim");
    } else {
      glide.classList.add("no-anim");
      place(on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight);
      void glide.offsetWidth;
      glide.classList.remove("no-anim");
      return;
    }
    place(on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight);
  }
  /* 카드 노드 재사용: 검색·필터 때마다 innerHTML로 전체를 다시 만들면
     썸네일이 새로 디코딩되고 등장 애니메이션이 재생돼 화면이 번쩍인다.
     키별 노드를 캐시해 순서만 옮기고, 텍스트 영역만 필요할 때 교체한다. */
  var cardCache = {}, gridFirstRender = true;
  function cardNode(key, html) {
    var el = cardCache[key];
    if (!el) {
      var tpl = document.createElement("template");
      tpl.innerHTML = html.trim();
      el = tpl.content.firstElementChild;
      if (gridFirstRender) {
        el.classList.add("enter");
        /* 등장 애니메이션은 첫 렌더 1회만: 끝나면 enter를 떼어 캐시 노드가 다시 붙을 때 재생되지 않게 */
        el.addEventListener("animationend", function onRise(e) {
          if (e.target !== el) return;
          el.removeEventListener("animationend", onRise);
          el.classList.remove("enter");
        });
      }
      cardCache[key] = el;
      return el;
    }
    el.classList.remove("enter"); /* 캐시 노드 재사용(검색·탭 전환)·재삽입 시 rise 애니메이션 재생 방지 */
    var tpl2 = document.createElement("template");
    tpl2.innerHTML = html.trim();
    var fresh = tpl2.content.firstElementChild;
    var oldIn = el.querySelector(".card-in"), newIn = fresh.querySelector(".card-in");
    if (oldIn && newIn && oldIn.innerHTML !== newIn.innerHTML) oldIn.replaceWith(newIn);
    return el;
  }
  function syncGridNodes(grid, nodes) {
    var keep = {};
    nodes.forEach(function (n) { keep[n.dataset.gkey] = n; });
    Array.prototype.slice.call(grid.children).forEach(function (ch) {
      if (!keep[ch.dataset.gkey]) ch.remove();
    });
    nodes.forEach(function (n, i) {
      if (grid.children[i] !== n) grid.insertBefore(n, grid.children[i] || null);
    });
  }
  function renderGrid() {
    var grid = $("grid"), note = $("listNote"), nodes = [];
    if (activeCat === "sets") {
      var pkgs = groupedDiscountPackages(st);
      PACKAGE_GROUPS.forEach(function (g) {
        var rows = pkgs.filter(function (x) { return x.group === g[0]; });
        if (!rows.length) return;
        var h = cardCache["h:" + g[0]];
        if (!h) {
          h = document.createElement("h2");
          h.className = "package-group-title"; h.textContent = g[1];
          h.dataset.gkey = "h:" + g[0]; cardCache["h:" + g[0]] = h;
        }
        nodes.push(h);
        rows.forEach(function (x) {
          var key = x.kind === "bulk" ? "b:" + x.item.id : "p:" + x.item.id;
          var el = cardNode(key, x.kind === "bulk" ? bulkCardHtml(x.item) : cardHtml(x.item));
          el.dataset.gkey = key; nodes.push(el);
        });
      });
      if (!nodes.length) nodes.push(cardNode("empty:sets", '<p class="empty">지금 진행 중인 할인 패키지가 없어요.</p>'));
      nodes.forEach(function (n) { if (!n.dataset.gkey) n.dataset.gkey = "empty:sets"; });
      syncGridNodes(grid, nodes);
      note.textContent = "할인 패키지는 이미 구매한 구성품을 제외한 가격으로 계산돼요.";
      gridFirstRender = false;
      return;
    }
    var list = visibleProducts(st, { cat: activeCat, query: query, genre: genre, situation: situation, sortPopular: sortPopular });
    if (list.length) {
      nodes = list.map(function (p) {
        var el = cardNode("p:" + p.id, cardHtml(p));
        el.dataset.gkey = "p:" + p.id;
        return el;
      });
    } else {
      var empty = cardNode("empty:search", '<p class="empty">찾는 프리셋이 없어요. 다른 단어로 검색해 보세요.</p>');
      empty.dataset.gkey = "empty:search"; nodes = [empty];
    }
    syncGridNodes(grid, nodes);
    note.textContent = query ? '"' + query + '" 검색 결과 ' + list.length + "종" : "";
    gridFirstRender = false;
  }
  /* N+M 무료 슬롯: 라이브 공개 페이지와 같은 시스템.
     장바구니 배너 + 무료 슬롯 행(채워진 행/빈 행/진행 행), 행을 누르면
     선택 창, 목록에서 고르기 바, 확정 팝업, 빈 슬롯 구매 확인. */
  var slotListCat = null, slotPickCat = null, slotPickSel = {}, slotPickFree = false;
  var slotPopShown = {}, slotEmptyProceed = false;
  function slotLabel(cat) { return { season: "시즌", special: "스페셜", canon: "캐논", nikon: "니콘" }[cat] || cat; }
  function slotUnit(cat) { return { season: "프리셋", special: "프리셋", canon: "픽쳐스타일", nikon: "픽쳐컨트롤" }[cat] || "상품"; }
  function slotInfo(cat, t) { return (t || totals(st)).slotInfo.categories[cat] || null; }
  function slotBlocked(cat, t) {
    if (!cat || !slotActive(st, cat)) return true;
    var info = slotInfo(cat, t);
    return !!(info && ["bulk_wins", "bulk_package_conflict", "bulk_wins_tie", "set_conflict", "code_wins", "time_sale_wins"].indexOf(info.reason) >= 0);
  }
  function slotPaidCount(cat, t) { var i = slotInfo(cat, t); return i ? i.paid_qty : 0; }
  function slotEmptyCount(cat, t) { var i = slotInfo(cat, t); return i ? (i.unclaimed_free_slots || 0) : 0; }
  function slotNeed(cat, t) {
    if (!slotActive(st, cat)) return 0;
    var cfg = st.slotCfgs[cat]; if (!(cfg.buy > 0)) return 0;
    var rest = slotPaidCount(cat, t) % cfg.buy;
    return rest === 0 ? cfg.buy : cfg.buy - rest;
  }
  function slotEarnedCount(cat, t) {
    var cfg = st.slotCfgs[cat]; if (!cfg || !(cfg.buy > 0)) return 0;
    return Math.floor(slotPaidCount(cat, t) / cfg.buy) * cfg.free;
  }
  function renderSlotCart(t) {
    if (!slotActive(st)) return "";
    var html = "";
    ["season", "special", "canon", "nikon"].forEach(function (cat) {
      if (!slotActive(st, cat)) return;
      var cfg = st.slotCfgs[cat], info = t.slotInfo.categories[cat];
      if (!info || info.total <= 0) return;
      if (["bulk_package_conflict", "set_conflict", "code_wins", "time_sale_wins", "bulk_wins", "bulk_wins_tie"].indexOf(info.reason) >= 0) return;
      var label = slotLabel(cat) + " " + cfg.buy + "+" + cfg.free;
      var paid = info.paid_qty, earned = info.entitled_free;
      var chosen = (info.valid_selected_free_ids || []).map(function (id) { return st.byId[id]; }).filter(Boolean);
      var empty = info.unclaimed_free_slots || 0;
      if (earned > 0) {
        html += '<div class="slot-banner">' + esc(label) + " — 유료 " + paid + "개 · 무료 " + chosen.length + "/" + earned + "칸 선택" +
          (empty > 0 ? " · 빈 슬롯 " + empty + "개를 채워주세요." : " · 다 채웠어요.") + "</div>";
        chosen.forEach(function (pp, i) {
          html += '<div class="slot-row"><span class="nm"><b>무료 슬롯 ' + (i + 1) + "</b> · " + esc(pp.name) +
            '</span><span class="pr"><s>' + won(pp.price) + "</s> 0원</span></div>";
        });
        for (var si = 0; si < empty; si++) {
          html += '<button type="button" class="slot-row" data-slot-pick="' + cat + '">' +
            '<span class="nm"><b>무료 슬롯 ' + (chosen.length + si + 1) + "</b> · 눌러서 " + slotUnit(cat) + ' 고르기</span>' +
            '<span class="pr">0원</span></button>';
        }
      } else if (paid > 0) {
        var need = cfg.buy - (paid % cfg.buy);
        html += '<div class="slot-banner">' + esc(label) + " 진행 중 — " + need +
          "개 더 담으면 무료 슬롯 " + cfg.free + '개 확정!</div>' +
          '<button type="button" class="slot-row" data-slot-pick="' + cat + '">' +
          '<span class="nm"><b>+ 무료 슬롯</b> · ' + slotLabel(cat) + " " + slotUnit(cat) + ' 골라 담기</span>' +
          '<span class="pr">담기</span></button>';
      }
    });
    return html;
  }
  function renderSlotListBar() {
    var bar = $("slotListBar"); if (!bar) return;
    if (!slotListCat || slotBlocked(slotListCat)) { bar.hidden = true; bar.textContent = ""; return; }
    var empty = slotEmptyCount(slotListCat);
    bar.hidden = false;
    bar.textContent = empty > 0
      ? slotLabel(slotListCat) + " 무료 슬롯 " + empty + "개 남음 · 골라 담으면 0원 · 눌러서 장바구니 보기"
      : slotLabel(slotListCat) + " " + slotNeed(slotListCat) + "개 더 담으면 무료 슬롯 " +
        st.slotCfgs[slotListCat].free + "개 확정! · 눌러서 장바구니 보기";
  }
  function closeSlotOverlays() {
    ["slotPopOv", "slotPickOv", "slotEmptyOv"].forEach(function (id) { $(id).classList.remove("open"); });
    if (!detailId && !$("cartSheet").classList.contains("open")) document.body.classList.remove("lock");
  }
  function openSlotPicker(cat) {
    slotPickCat = cat; slotPickSel = {};
    var empty = slotEmptyCount(cat);
    slotPickFree = empty > 0;
    var label = slotLabel(cat);
    $("slotPickTitle").textContent = label + " " + slotUnit(cat) + " 담기";
    $("slotPickDesc").textContent = slotPickFree
      ? "무료 슬롯 " + empty + "칸이 비어 있어요. 무료로 받을 " + label + " " + slotUnit(cat) + "을 골라주세요. (고른 상품이 0원)"
      : slotNeed(cat) + "개 더 담으면 무료 슬롯 " + st.slotCfgs[cat].free + "개 확정! " + label + " " + slotUnit(cat) + "을 골라주세요.";
    $("slotPickGrid").innerHTML = st.products.filter(function (p) {
      return p.cat === cat && isActive(p) && !st.cart[p.id] && !isOwned(st, p.id) && !isFree(p) && p.price > 0;
    }).map(function (p) {
      return '<button type="button" class="slot-pick" data-slot-item="' + p.id + '">' +
        '<img src="' + thumbSrc(p) + '" alt="" loading="lazy" onerror="this.style.opacity=0">' +
        '<span class="nm">' + esc(p.name) + '</span><span class="nm">' + won(p.price) + " 담기</span></button>";
    }).join("");
    closeSlotOverlays();
    $("slotPickOv").classList.add("open"); document.body.classList.add("lock");
  }
  function goSlotList(cat) {
    if (!cat) return;
    slotListCat = cat;
    closeSlotOverlays(); closeCart(); if (detailId) closeDetail();
    activeCat = cat; renderAll();
    var tabs = $("tabs"); if (tabs) window.scrollTo({ top: Math.max(0, tabs.offsetTop - 8), behavior: "smooth" });
    var empty = slotEmptyCount(cat);
    toast(empty > 0
      ? slotLabel(cat) + " 무료 슬롯 " + empty + "개 남음 · 골라 담으면 0원"
      : slotLabel(cat) + " 목록에서 골라 담으세요");
  }
  function syncSlotPopShown(t) {
    ["season", "special", "canon", "nikon"].forEach(function (cat) {
      var earned = slotEarnedCount(cat, t);
      if (earned < (slotPopShown[cat] || 0)) slotPopShown[cat] = earned;
    });
  }
  function maybeSlotPopup(t) {
    syncSlotPopShown(t);
    var hit = null, added = 0;
    ["season", "special", "canon", "nikon"].forEach(function (cat) {
      var earned = slotEarnedCount(cat, t), shown = slotPopShown[cat] || 0;
      if (earned <= shown) return;
      slotPopShown[cat] = earned;
      if (!slotActive(st, cat) || slotBlocked(cat, t)) return;
      hit = cat; added = earned - shown;
    });
    if (!hit || hit === slotListCat) return;
    openCart();
    $("slotPopText").textContent = slotLabel(hit) + " 무료 슬롯 " + added + "개 확정!";
    $("slotPopDesc").textContent = "무료로 받을 " + slotUnit(hit) + " " + added + "종을 골라 담으세요.";
    $("slotPopGo").textContent = "무료 " + slotUnit(hit) + " 고르기";
    $("slotPopGo").onclick = function () { openSlotPicker(hit); };
    $("slotPopLater").onclick = closeSlotOverlays;
    $("slotPopOv").classList.add("open"); document.body.classList.add("lock");
  }
  function emptySlotList(t) {
    var out = [];
    ["season", "special", "canon", "nikon"].forEach(function (cat) {
      if (!slotActive(st, cat) || slotBlocked(cat, t)) return;
      var empty = slotEmptyCount(cat, t);
      if (empty > 0) out.push({ cat: cat, empty: empty });
    });
    return out;
  }
  function checkEmptySlots(t) {
    var list = emptySlotList(t);
    if (!list.length) return false;
    var total = list.reduce(function (sum, x) { return sum + x.empty; }, 0);
    $("slotEmptyText").textContent = "무료 슬롯 " + total + "개가 비어 있어요!";
    $("slotEmptyDesc").textContent =
      list.map(function (x) { return slotLabel(x.cat) + " 무료 슬롯 " + x.empty + "개"; }).join(" · ") +
      "를 채우지 않고 구매하시겠어요? 채우면 무료로 받을 수 있어요.";
    $("slotEmptyFill").onclick = function () { openSlotPicker(list[0].cat); };
    $("slotEmptyProceed").onclick = function () {
      closeSlotOverlays(); slotEmptyProceed = true; submitOrder();
    };
    $("slotEmptyOv").classList.add("open"); document.body.classList.add("lock");
    return true;
  }
  function animateTotal(el, to) {
    var from = lastTotalShown; lastTotalShown = to;
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = won(to); return; }
    var start = performance.now(), dur = 420;
    function step(now) {
      var k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = won(Math.round(from + (to - from) * e));
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function renderCart() {
    var t = totals(st);
    var ids = cartIds(st);
    $("cartCount").textContent = t.n ? t.n + "종" : "";
    $("clearCart").hidden = !t.n;
    $("cartBarTotal").textContent = t.n ? won(t.total) : "장바구니 비어 있음";
    $("cartBar").classList.toggle("has", t.n > 0);
    var list = $("cartItems");
    if (!ids.length) {
      list.innerHTML = '<p class="empty">아직 담은 프리셋이 없어요.<br>마음에 드는 색감부터 담아 보세요.</p>';
    } else {
      var groups = cartGroups(st, t);
      function citemHtml(id) {
        var p = st.byId[id];
        var isSlotFree = t.slotIds.indexOf(id) >= 0;
        var alloc = t.codeAlloc[id] || 0, sale = saleState(st, p);
        var off = isSlotFree ? p.price : Math.max(alloc, sale ? sale.off : 0);
        var price = p.price - off;
        return '<div class="citem"><img src="' + thumbSrc(p) + '" alt="" loading="lazy" width="56" height="42" onerror="this.style.opacity=0">' +
          '<div class="cinfo"><p class="cname">' + nameHtml(p.name) + "</p>" +
          '<p class="cmeta">' + esc(CAT_LABEL[p.cat] || p.cat) + (isSlotFree ? ' <span class="slot-free-badge">무료 슬롯</span>' : "") + "</p>" +
          "</div>" +
          '<p class="cprice">' + (off > 0 ? '<s class="was">' + won(p.price) + "</s> " : "") + "<b>" + won(price) + "</b></p>" +
          '<button type="button" class="rm" data-remove="' + id + '" aria-label="' + esc(p.name) + ' 빼기">✕</button></div>';
      }
      function pkgItemHtml(pkg, id) {
        var p = st.byId[id];
        if (!p) return "";
        var isSlotFree = t.slotIds.indexOf(id) >= 0;
        var canRemove = pkg.kind !== "set" && !!st.cart[id];
        return '<div class="pkg-item"><div class="cinfo"><p class="pkg-name">' + nameHtml(p.name) + "</p>" +
          '<p class="cmeta">' + esc(CAT_LABEL[p.cat] || p.cat) +
          (isOwned(st, id) ? " · 구매함" : "") + (isSlotFree ? ' <span class="slot-free-badge">무료 슬롯</span>' : "") + "</p></div>" +
          '<p class="cprice">' + won(p.price) + "</p>" +
          (canRemove ? '<button type="button" class="rm" data-remove="' + id + '" aria-label="' + esc(p.name) + ' 빼기">✕</button>' : "") + "</div>";
      }
      function pkgHtml(pkg) {
        var cover = st.byId[pkg.coverId];
        var expanded = !!expandedPackages[pkg.key];
        var rmAttr = pkg.kind === "bulk" ? 'data-remove-bulk="' + esc(pkg.bulkId) + '"'
          : pkg.kind === "legacy" ? 'data-remove-legacy="1"'
          : 'data-remove="' + pkg.setId + '"';
        var meta = "할인 패키지 · " + pkg.n + "종" +
          (pkg.scopeLabel ? " · " + esc(pkg.scopeLabel) : "") +
          (pkg.ownedN ? " · 구매함 " + pkg.ownedN + "종 제외" : "");
        var html = '<div class="citem pkg">' +
          (cover ? '<img src="' + thumbSrc(cover) + '" alt="" loading="lazy" width="56" height="42" onerror="this.style.opacity=0">' : "") +
          '<div class="cinfo"><p class="cname">' + nameHtml(pkg.name) + "</p>" +
          '<p class="cmeta">' + meta + "</p>" +
          '<p class="pkg-price">' + (pkg.effPrice < pkg.sub ? '<s class="was">' + won(pkg.sub) + "</s>" : "") +
          "<b>" + won(pkg.effPrice) + "</b></p>" +
          '<button type="button" class="pkg-toggle" data-pkg-toggle="' + esc(pkg.key) + '" aria-expanded="' + expanded + '">' +
          (expanded ? "목록 닫기" : "목록 확인") + "</button></div>" +
          '<button type="button" class="rm" ' + rmAttr + ' aria-label="' + esc(pkg.name) + ' 패키지 빼기">✕</button></div>';
        if (expanded) html += '<div class="pkg-list">' + pkg.ids.map(function (id) { return pkgItemHtml(pkg, id); }).join("") + "</div>";
        return html;
      }
      list.innerHTML = groups.packages.map(pkgHtml).join("") + groups.singles.map(citemHtml).join("");
    }
    $("slotArea").innerHTML = renderSlotCart(t);
    renderSlotListBar();
    var lines = [];
    lines.push('<div class="brow"><span>상품 합계</span><span>' + won(t.sub) + "</span></div>");
    if (t.dItem) lines.push('<div class="brow disc"><span>개별 할인 ' + t.itemN + '종</span><span>−' + won(t.dItem) + "</span></div>");
    t.bulkDiscs.forEach(function (info) {
      if (info.extra > 0) lines.push('<div class="brow disc"><span>' + esc(info.name) + " " + rateLabel(info.rate) + '% 할인</span><span>−' + won(info.extra) + "</span></div>");
    });
    if (t.gSet && t.gSet.extra > 0) lines.push('<div class="brow disc"><span>' + esc(t.gSet.name) + " " + rateLabel(t.gSet.rate) + '% 할인</span><span>−' + won(t.gSet.extra) + "</span></div>");
    t.setDiscs.forEach(function (info) {
      if (info.extra > 0) lines.push('<div class="brow disc"><span>' + esc(info.name) + " " + rateLabel(info.rate) + '% 할인</span><span>−' + won(info.extra) + "</span></div>");
    });
    if (t.dCode) lines.push('<div class="brow disc"><span>할인코드 ' + esc(st.appliedCode.code) + " " + rateLabel(displayCodePercent(st)) + '% 할인</span><span>−' + won(t.dCode) + "</span></div>");
    if (t.dStack) lines.push('<div class="brow disc"><span>기존 구매자 더하기 코드 ' + esc(st.appliedStackCode.code) + " 최종 가격 " + rateLabel(displayCodePercent(st, st.appliedStackCode)) + '% 추가 할인</span><span>−' + won(t.dStack) + "</span></div>");
    if (t.dSlot) lines.push('<div class="brow disc"><span>무료 슬롯 ' + t.slotIds.length + '종 무료</span><span>−' + won(t.dSlot) + "</span></div>");
    if (t.dOverlap) lines.push('<div class="brow disc"><span>중복 구성 제외</span><span>−' + won(t.dOverlap) + "</span></div>");
    $("breakdown").innerHTML = lines.join("");
    animateTotal($("totalAmount"), t.total);
    $("buyNow").disabled = !t.n || orderSending;
    renderCodeNotice(t);
    railFollow();
    return t;
  }
  function renderCodeNotice(t) {
    var el = $("codeNotice");
    if (!st.appliedCode && !st.appliedStackCode) { el.hidden = true; el.innerHTML = ""; return; }
    if (!st.appliedCode && st.appliedStackCode) {
      el.hidden = false;
      el.innerHTML = "<span>최종 가격 " + rateLabel(displayCodePercent(st, st.appliedStackCode)) + "% 추가 할인 적용 중" + (t.dStack > 0 ? " · −" + won(t.dStack) : "") + '</span><button type="button" id="codeRemove" aria-label="할인코드 해제">해제</button>';
      $("codeRemove").addEventListener("click", clearCode);
      return;
    }
    var c = st.appliedCode, msg = "";
    if (c.revealFree && c.percent === 0) msg = "무료 프리셋이 공개됐어요. 전체 탭에서 담아 주세요.";
    else if (!t.codeMinItemsMet) msg = c.minItems + "개 이상 구매 시 " + rateLabel(c.percent) + "% 할인이 적용돼요. (지금 " + codeTargetCount(st) + "개)";
    else if (!t.codeMinOrderMet) msg = won(c.minOrderAmount) + " 이상 주문 시 " + rateLabel(c.percent) + "% 할인이 적용돼요.";
    else if (t.dCode > 0 || t.dStack > 0) msg = "할인코드 " + rateLabel(displayCodePercent(st)) + "% 할인 적용 중 · −" + won(t.dCode) +
      (st.appliedStackCode ? " · 최종 가격 " + rateLabel(displayCodePercent(st, st.appliedStackCode)) + "% 추가 할인" + (t.dStack > 0 ? " · −" + won(t.dStack) : "") : "");
    else msg = "코드는 적용됐지만 지금 장바구니에서는 더 큰 할인이 적용돼 코드 할인은 0원이에요.";
    el.hidden = false;
    el.innerHTML = "<span>" + esc(msg) + '</span><button type="button" id="codeRemove" aria-label="할인코드 해제">해제</button>';
    $("codeRemove").addEventListener("click", clearCode);
  }
  function renderAll() { renderTabs(); renderGrid(); renderCart(); if (detailId) renderDetail(detailId, true); }
  /* 담기/빼기 전용 갱신: 그리드·탭·상세창을 다시 만들지 않는다.
     전체 재렌더는 카드 171장과 썸네일을 새로 만들고 등장 애니메이션을
     재생해서 화면이 반짝인다. 버튼 상태·가격·장바구니만 제자리에서 바꾼다. */
  function syncCartUi() {
    document.querySelectorAll("[data-add]").forEach(function (btn) {
      var p = st.byId[Number(btn.dataset.add)]; if (!p) return;
      var inCart = !!st.cart[p.id], owned = isOwned(st, p.id) && !isSet(p);
      var detail = btn.classList.contains("detail-add");
      var label = owned && !inCart ? "구매함" : inCart ? (detail ? "담음 ✓ · 빼기" : "담음 ✓") : (detail ? "장바구니에 담기" : "담기");
      if (btn.textContent !== label) btn.textContent = label;
      btn.classList.toggle("added", inCart);
      btn.disabled = owned && !inCart;
      btn.setAttribute("aria-pressed", inCart);
      if (!detail) btn.setAttribute("aria-label", p.name + " " + label);
    });
    document.querySelectorAll("[data-bulk]").forEach(function (btn) {
      var b = visibleBulk(st).filter(function (x) { return x.id === btn.dataset.bulk; })[0]; if (!b) return;
      var inCart = packageComplete(st, bulkIds(st, b));
      var label = inCart ? "담음 ✓" : "담기";
      if (btn.textContent !== label) btn.textContent = label;
      btn.classList.toggle("added", inCart);
      btn.setAttribute("aria-pressed", inCart);
    });
    /* 코드 최소 개수 경계를 넘으면 표시 가격이 바뀌므로 가격 글자만 교체 */
    document.querySelectorAll("[data-card]").forEach(function (card) {
      var p = st.byId[Number(card.dataset.card)], el = card.querySelector(".price");
      if (!p || !el) return;
      var html = priceHtml(p);
      if (el.innerHTML !== html) el.innerHTML = html;
    });
    document.querySelectorAll("[data-bulkcard]").forEach(function (card) {
      var b = visibleBulk(st).filter(function (x) { return x.id === card.dataset.bulkcard; })[0];
      var el = card.querySelector(".price"); if (!b || !el) return;
      var html = bulkPriceHtml(b);
      if (el.innerHTML !== html) el.innerHTML = html;
    });
    if (detailId && st.byId[detailId]) {
      var dp = document.querySelector(".detail-price");
      if (dp) { var dh = priceHtml(st.byId[detailId]); if (dp.innerHTML !== dh) dp.innerHTML = dh; }
    }
    /* 장바구니를 다시 그릴 때 이미 디코딩된 썸네일 노드를 재사용해 깜빡임 방지 */
    var oldImgs = {};
    document.querySelectorAll("#cartItems img").forEach(function (img) {
      var src = img.getAttribute("src");
      if (src && !oldImgs[src]) oldImgs[src] = img;
    });
    renderCart();
    document.querySelectorAll("#cartItems img").forEach(function (img) {
      var old = oldImgs[img.getAttribute("src")];
      if (old && old !== img) img.replaceWith(old);
    });
  }

  /* ---------- detail modal + sample carousel ---------- */
  var sampleState = { imgs: [], i: 0, id: null };
  function guideLine(p) {
    if (p.guideReady === false) return "";
    if (p.cat === "special") return "<b>스페셜 프리셋 전용 가이드북 포함</b> — 공통 사용설명서 + 프리셋 사용 가이드 함께 발송";
    if (p.cat === "season") return "<b>가이드북 포함</b> — 공통 사용설명서 + 프리셋 사용 가이드 함께 발송";
    if (p.cat === "canon") return "<b>가이드북 포함</b> — 캐논 픽쳐스타일 적용법 + 이 픽쳐스타일 심화 가이드 함께 발송";
    if (p.cat === "nikon") return "<b>가이드북 포함</b> — 니콘 픽쳐컨트롤 적용법 + 이 픽쳐컨트롤 심화 가이드 함께 발송";
    return "";
  }
  function renderDetail(id, keepSamples) {
    var p = st.byId[id]; if (!p) return;
    detailId = id;
    var inCart = !!st.cart[p.id];
    var slotLine = "";
    if (slotActive(st, p.cat) && p.price > 0 && p.cat !== "bundle") {
      var cfg = st.slotCfgs[p.cat];
      slotLine = '<p class="slot-line">' + esc(CAT_LABEL[p.cat]) + " " + cfg.buy + "+" + cfg.free + " 자동 적용 대상 (" +
        esc(CAT_LABEL[p.cat]) + " " + (cfg.buy + cfg.free) + "개 선택 시 " + cfg.free + "개 무료)</p>";
    }
    var compat = "";
    if (p.cat === "nikon") compat = /플[랙렉]시블|flexible/i.test(p.desc || "")
      ? "플렉시블 컬러 픽쳐컨트롤 호환 바디 <b><span class=\"nw\">Z8</span> · <span class=\"nw\">Z6III</span> · <span class=\"nw\">Z50II</span> · <span class=\"nw\">Zf</span> · <span class=\"nw\">Z5II</span> · <span class=\"nw\">Z5IIc</span></b>" : "니콘 <b><span class=\"nw\">Z마운트 바디용</span></b> 픽쳐컨트롤";
    var page = guideCatalogPage(p);
    $("detailSheet").innerHTML =
      '<button type="button" class="x" data-close-detail aria-label="닫기">✕</button>' +
      '<div class="carousel" id="carousel"><div class="track" id="sampleTrack"></div>' +
      '<button type="button" class="car-btn prev" id="samplePrev" aria-label="이전 사진">‹</button>' +
      '<button type="button" class="car-btn next" id="sampleNext" aria-label="다음 사진">›</button></div>' +
      '<div class="dots" id="sampleDots" aria-hidden="true"></div>' +
      '<div class="detail-body"><h2>' + nameHtml(p.name) + "</h2>" + badgesHtml(p) +
      '<p class="meta">' + esc(CAT_LABEL[p.cat] || p.cat) + (p.renewed ? " · 리뉴얼" : "") + "</p>" +
      '<p class="detail-price">' + priceHtml(p) + "</p>" +
      (p.cat === "bundle" ? '<p class="desc">스페셜+시즌 전체 일괄 구매 시에만 무료 포함되는 전용 프리셋. 개별 구매 불가.</p>'
        : '<button type="button" class="detail-add' + (inCart ? " added" : "") + '" data-add="' + p.id + '"' +
          (isOwned(st, p.id) && !isSet(p) && !inCart ? " disabled" : "") + ">" +
          (isOwned(st, p.id) && !isSet(p) && !inCart ? "구매함" : inCart ? "담음 ✓ · 빼기" : "장바구니에 담기") + "</button>") +
      slotLine +
      (compat ? '<p><span class="compat-chip">' + compat + "</span></p>" : "") +
      (p.fix > 0 ? '<p class="desc">파생 버전 fix ' + p.fix + "종 무료 포함.</p>" : "") +
      (guideLine(p) ? '<p class="guide-note">' + guideLine(p) + "</p>" : "") +
      (p.desc ? '<p class="desc">' + esc(p.desc) + "</p>" : "") +
      '<p class="buy-trust">입금 확인 후 5분 내 메일 발송 · 가이드북 PDF 포함</p>' +
      (p.blog ? '<a class="bloglink" href="' + esc(p.blog) + '" target="_blank" rel="noopener noreferrer">블로그에서 샘플사진 더 보기 ↗</a>' : "") +
      (p.guideReady !== false && page ? '<a class="bloglink" href="https://ahr011.github.io/guide.html#page=' + page + '" target="_blank" rel="noopener">프리셋 가이드에서 설명 더 보기 ↗</a>' : "") +
      "</div>";
    if (!keepSamples || sampleState.id !== id) loadSamples(p);
    else paintCarousel(false);
  }
  function paintCarousel(anim) {
    var track = $("sampleTrack"); if (!track) return;
    track.innerHTML = sampleState.imgs.map(function (it) {
      return '<div class="slide"><span class="thumb-bg" style="background-image:url(' + it.src + ')"></span>' +
        '<img src="' + it.src + '" alt="" draggable="false" style="object-position:' + it.x + "% " + it.y + '%"></div>';
    }).join("");
    goSlide(sampleState.i, anim);
    var multi = sampleState.imgs.length > 1;
    $("samplePrev").style.display = multi ? "" : "none";
    $("sampleNext").style.display = multi ? "" : "none";
  }
  function goSlide(n, anim) {
    var len = sampleState.imgs.length; if (!len) return;
    sampleState.i = Math.max(0, Math.min(len - 1, n));
    var track = $("sampleTrack"); if (!track) return;
    track.style.transition = anim && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "transform .38s cubic-bezier(.22,1,.36,1)" : "none";
    track.style.transform = "translateX(" + (-sampleState.i * 100) + "%)";
    var dots = $("sampleDots");
    if (dots) dots.innerHTML = sampleState.imgs.map(function (_, k) { return '<span class="dot' + (k === sampleState.i ? " on" : "") + '"></span>'; }).join("");
  }
  var overridesPromise = null;
  function ensureOverrides() { /* sampleOverrides(약 3.9MB)는 상세 열 때만 늦게 불러옴 */
    if (Object.keys(st.sampleOverrides).length) return Promise.resolve();
    if (!overridesPromise) overridesPromise = fetch("sample-overrides.json", { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { st.sampleOverrides = d || {}; })
      .catch(function () { st.sampleOverrides = {}; });
    return overridesPromise;
  }
  function loadSamples(p) {
    sampleState = { imgs: [{ src: thumbSrc(p), x: 50, y: 50 }], i: 0, id: p.id };
    paintCarousel(false);
    if (!Object.keys(st.sampleOverrides).length) { ensureOverrides().then(function () { if (sampleState.id === p.id) loadSamples(p); }); return; }
    var override = st.sampleOverrides[p.id] || st.sampleOverrides[String(p.id)];
    function finish(list) {
      if (sampleState.id !== p.id) return;
      var extra = [];
      if (override && override.length) {
        override.forEach(function (it) {
          if (!it) return;
          var src = it.src || (Array.isArray(list) ? list[it.blogIndex] : null);
          if (src) extra.push({ src: src, x: it.x == null ? 50 : it.x, y: it.y == null ? 50 : it.y });
        });
      } else if (Array.isArray(list)) {
        extra = list.filter(Boolean).map(function (src) { return { src: src, x: 50, y: 50 }; });
      }
      if (extra.length) { sampleState.imgs = sampleState.imgs.concat(extra); paintCarousel(false); }
    }
    if (override && !override.some(function (it) { return it && it.blogIndex != null; })) { finish(null); return; }
    fetch("https://ahr011.github.io/assets/samples/" + p.id + ".json").then(function (r) { return r.ok ? r.json() : null; })
      .then(finish).catch(function () { finish(null); });
  }
  function openDetail(id) {
    var p = st.byId[id]; if (!p || !isActive(p)) return;
    if (isFree(p) && !(st.appliedCode && st.appliedCode.revealFree)) return;
    renderDetail(id, false);
    $("detailOv").classList.add("open");
    document.body.classList.add("lock");
    gaEvent("view_item", { value: isSet(p) ? setPersonalPrice(st, p) : p.price, items: [{ item_id: String(p.id), item_name: p.name }] });
    var x = $("detailSheet").querySelector("[data-close-detail]"); if (x) x.focus();
  }
  function closeDetail() { $("detailOv").classList.remove("open"); detailId = null; if (!$("cartSheet").classList.contains("open")) document.body.classList.remove("lock"); }

  /* ---------- code / owned ---------- */
  function applyCodeEntry(entry) {
    if (entry.stackable) st.appliedStackCode = entry; else st.appliedCode = entry;
    if (entry.revealFree && entry.freeProducts && entry.freeProducts.length) {
      entry.freeProducts.slice(0, 1).forEach(function (fp) {
        var p = normalizeProduct(Object.assign({}, fp, { category: "free", price: 0, free: true }));
        if (!st.byId[p.id]) { st.products.push(p); st.byId[p.id] = p; }
      });
    }
    try { localStorage.setItem("sunfilm_code", entry.code); } catch (e) {}
    renderAll();
  }
  function clearCode() {
    st.appliedCode = null; st.appliedStackCode = null;
    cartIds(st).forEach(function (id) { if (isFree(st.byId[id])) removeFromCart(st, id); });
    try { localStorage.removeItem("sunfilm_code"); } catch (e) {}
    $("codeInput").value = ""; setCodeMsg("", false);
    renderAll();
  }
  function setCodeMsg(msg, isError) {
    var el = $("codeMsg"); el.textContent = msg || ""; el.className = "fieldmsg" + (msg ? " show" : "") + (isError ? " error" : "");
    if (isError && msg) $("codePanel").open = true; /* 평소 한 줄 접힘, 오류 시 자동 펼침 (피클 조건) */
  }
  function submitCode(raw, opts) {
    var code = normalizeCode(raw);
    if (!code) { setCodeMsg("할인코드를 입력해 주세요.", true); return Promise.resolve(false); }
    setCodeMsg("코드 확인 중…", false);
    return decryptValidCode(st, code).then(function (res) {
      if (res.entry) {
        applyCodeEntry(res.entry);
        /* GA4 coupon_apply: 직접 적용할 때만(주소 ?code=·저장 코드 자동 복원은 v1과 동일하게 미발화). */
        if (!(opts && opts.auto)) {
          gaEvent("coupon_apply", {
            discount_percent: Math.max(0, Math.round(Number(displayCodePercent(st, res.entry)) || 0)),
            reveal_free: res.entry.revealFree ? 1 : 0,
            item_count: cartIds(st).length,
            value: totals(st).total
          });
        }
        setCodeMsg(res.entry.revealFree && res.entry.percent === 0 ? "무료 프리셋이 공개됐어요." : "할인코드가 적용됐어요.", false);
        return true;
      }
      setCodeMsg(codeFailMessage(code, res.error), true);
      return false;
    });
  }
  function setOwnedMsg(msg, isError) {
    var el = $("ownedMsg"); el.textContent = msg || ""; el.className = "fieldmsg" + (msg ? " show" : "") + (isError ? " error" : "");
    if (isError && msg) $("ownedPanel").open = true; /* 평소 한 줄 접힘, 오류 시 자동 펼침 (피클 조건) */
  }
  function submitOwned() {
    var name = $("ownedName").value.trim(), email = $("ownedEmail").value.trim();
    if (!name || !email) { setOwnedMsg("이름과 메일을 입력해 주세요.", true); return; }
    var btn = $("ownedCheck"); btn.disabled = true; setOwnedMsg("구매 내역 확인 중…", false);
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 10000) : null;
    fetch(RELAY + "/api/owned-lookup", { method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ name: name, email: email }), signal: controller ? controller.signal : undefined })
      .then(function (res) { return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok || !data || !Array.isArray(data.ownedIds) || !data.ownedIds.length) throw new Error("not found");
        return data.ownedIds;
      }); })
      .then(function (ids) {
        if (timer) clearTimeout(timer); btn.disabled = false;
        var r = applyOwned(st, ids, name, email);
        $("depositor").value = name; $("buyerEmail").value = email;
        setOwnedMsg("확인 완료 · 이미 구매한 상품 " + r.ownedN + "종을 표시했어요. 패키지는 이미 구매한 구성품을 제외한 가격으로 보여요." +
          (r.removed ? " 장바구니에서 구매함 " + r.removed + "종을 뺐어요." : ""), false);
        renderAll();
      })
      .catch(function () {
        if (timer) clearTimeout(timer); btn.disabled = false;
        setOwnedMsg("구매 내역을 찾지 못했어요. 주문 시 이름과 메일을 확인해 주세요.", true);
      });
  }

  /* ---------- order submit (relay first; fallback rules from live) ---------- */
  function fetchWithTimeout(url, options, ms) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms) : null;
    options.signal = controller ? controller.signal : undefined;
    return fetch(url, options).then(function (r) { if (timer) clearTimeout(timer); return r; },
      function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  function isPreview() { return typeof location !== "undefined" && /\/preview[-.]/.test(location.pathname); }
  function submitOrder() {
    if (orderSending || orderDone) return;
    var form = { email: $("buyerEmail").value, depositor: $("depositor").value, memo: $("memo").value };
    if (st.appliedCode && st.appliedCode.endsAt && Date.now() >= st.appliedCode.endsAt) {
      clearCode(); showErr("할인코드 만료 · 해제됨. 바뀐 입금 금액 확인 후 다시 시도."); return;
    }
    var v = validateOrder(st, form);
    if (!v.ok) {
      showErr(v.message);
      if (v.field === "email") $("buyerEmail").focus(); else if (v.field === "depositor") $("depositor").focus();
      return;
    }
    if (!slotEmptyProceed && checkEmptySlots(v.totals)) return;
    slotEmptyProceed = false;
    if (isPreview()) { showErr("프리뷰에서는 주문할 수 없어요. 실제 구매는 공개 페이지에서 해주세요."); return; }
    showErr("");
    gaEvent("begin_checkout", { value: v.totals.total, items: cartIds(st).map(function (id) { return { item_id: String(id) }; }) });
    var orderRef = "SF-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 8).toUpperCase();
    var order = buildOrder(st, form, attribution, orderRef);
    orderSending = true;
    var btn = $("buyNow"), start = Date.now();
    var submitAttempts = 0, relayAttempts = 0, fallbackAttempts = 0, submitChannel = "unconfirmed";
    btn.disabled = true;
    var tick = setInterval(function () { btn.textContent = "접수 중 · " + Math.floor((Date.now() - start) / 1000) + "초 · 창을 닫지 마세요"; }, 500);
    btn.textContent = "접수 중 · 0초 · 창을 닫지 마세요";
    function sendRelay() {
      submitAttempts++; relayAttempts++;
      return fetchWithTimeout(RELAY + "/api/public-orders", { method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(order.relayBody) }, 8000)
        .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.ok && data && data.ok) return;
          var err = new Error("relay submit failed"); err.status = res.status;
          err.code = data && (data.code || data.error); err.data = data; throw err;
        }); })
        .then(function () { submitChannel = "relay"; });
    }
    function sendFallback() {
      submitAttempts++; fallbackAttempts++;
      return fetchWithTimeout("https://formsubmit.co/ajax/" + encodeURIComponent(SELLER_EMAIL), { method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(order.payload) }, 20000)
        .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || String(data.success) !== "true") throw new Error("submit failed");
        }); })
        .then(function () { submitChannel = "fallback"; });
    }
    function done(confirmed) {
      clearInterval(tick); orderSending = false; orderDone = true;
      /* GA4 order_submit_timing/order_submit_error: a5026a3과 같은 파라미터. */
      try {
        if (typeof global.gtag === "function" && !global.__sunfilmOwner && !global.__sunfilmPreview) global.gtag("event", "order_submit_timing", {
          duration_ms: Date.now() - start,
          attempts: submitAttempts,
          relay_attempts: relayAttempts,
          fallback_attempts: fallbackAttempts,
          channel: submitChannel,
          result: confirmed ? "confirmed" : "unconfirmed",
          free_order: order.freeOrder ? 1 : 0
        });
      } catch (e) {}
      if (!confirmed) gaEvent("order_submit_error", {
        attempts: submitAttempts,
        relay_attempts: relayAttempts,
        fallback_attempts: fallbackAttempts,
        free_order: order.freeOrder ? 1 : 0,
        value: order.totals.total
      });
      if (confirmed) gaEvent("purchase", { transaction_id: orderRef, value: order.totals.total,
        items: cartIds(st).map(function (id) { return { item_id: String(id) }; }) });
      showOrderDone(order);
    }
    sendRelay().then(function () { done(true); }).catch(function (err) {
      if (fallbackDecision(err) === "stop") {
        clearInterval(tick); orderSending = false;
        btn.disabled = false; btn.textContent = "구매하기";
        showErr(serverRejectMessage(err) || "주문 내용을 확인하고 다시 시도해주세요.");
        return;
      }
      sendRelay().then(function () { done(true); }).catch(function (err2) {
        if (fallbackDecision(err2) === "stop") {
          clearInterval(tick); orderSending = false;
          btn.disabled = false; btn.textContent = "구매하기";
          showErr(serverRejectMessage(err2) || "주문 내용을 확인하고 다시 시도해주세요.");
          return;
        }
        sendFallback().then(function () { done(true); }).catch(function () {
          /* no failure screen (live): completion is shown, seller dedupes by orderRef */
          done(false);
        });
      });
    });
  }
  function showErr(msg) { var el = $("err"); el.textContent = msg || ""; el.hidden = !msg; }
  var deliveryNoticeText = "* 입금 확인 후 5분 내 즉시 발송됩니다.\n* 메일 주소 및 입금자명 오타 확인 부탁드립니다.\n* 실제 입금자명과 주문 시 입금자명이 같아야 자동 발송됩니다.\n* 입금 후 1시간 이상 미 수신 시에는 문의 부탁드립니다.";
  function showOrderDone(order) {
    var t = order.totals, box = $("doneSheet");
    box.innerHTML = '<div class="st">주문 접수 완료</div>' +
      (order.freeOrder
        ? "<p>" + t.n + "종 · 합계 <b>0원</b><br><b>" + esc(order.email) + "</b>로 매일 낮 12시 · 밤 9시 일괄 발송됩니다. (최대 12시간 내 도착)</p>"
        : "<p><b>" + esc(order.depositor) + "</b>님, " + t.n + "종 주문 접수 완료.<br>아래 계좌로 입금하면 자동 발송.</p>" +
          '<div class="bank"><div class="t">입금 계좌</div><div class="v">' +
          '<span class="acct">토스뱅크 100006810198 · 안형록</span>' +
          '<button class="copy" id="copyAcctDone" type="button">계좌 복사</button></div>' +
          '<div class="pay-row"><span>입금 금액</span><b>' + won(t.total) + "</b></div></div>" +
          "<p>입금 확인 후 <b>" + esc(order.email) + "</b>로 프리셋 파일 발송.</p>") +
      '<p class="done-notices">' + esc(deliveryNoticeText).replace(/\n/g, "<br>") + "</p>" +
      '<button class="subbtn" id="newOrder" type="button">확인하고 닫기</button>';
    $("doneOv").classList.add("open"); document.body.classList.add("lock");
    var copyBtn = $("copyAcctDone");
    if (copyBtn) copyBtn.addEventListener("click", function () {
      if (navigator.clipboard) navigator.clipboard.writeText("100006810198").then(function () { toast("계좌번호 복사됨"); });
    });
    $("newOrder").addEventListener("click", resetOrder);
    var btn = $("buyNow"); btn.disabled = false; btn.textContent = "주문 접수 완료 · 닫기";
    toast(order.freeOrder ? "주문 접수 완료 · 이메일로 파일 발송" : "주문 접수 완료 · 입금 확인 후 파일 발송");
  }
  function resetOrder() {
    st.cart = {}; st.slotFreeIds = []; orderDone = false;
    ["buyerEmail", "depositor", "memo"].forEach(function (id) { $(id).value = ""; });
    $("doneOv").classList.remove("open"); $("doneSheet").innerHTML = "";
    $("buyNow").textContent = "구매하기";
    closeCart(); renderAll();
  }
  function openCart() { $("cartSheet").classList.add("open"); document.body.classList.add("lock"); }
  function closeCart() { $("cartSheet").classList.remove("open"); if (!detailId) document.body.classList.remove("lock"); }

  /* ---------- theme: auto only (follows system) ---------- */
  function applyTheme() {
    var dark = matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }


  /* order rail follows scroll: sticky fails inside panel inner-scroll containers,
     so on PC switch to fixed once the slot top passes, computed from the slot box */
  function railFollow() {
    var rail = $("cartSheet"), slot = $("railSlot");
    if (!rail || !slot) return;
    if (window.innerWidth <= 1020) { rail.classList.remove("rail-fixed"); rail.style.left = rail.style.width = rail.style.top = rail.style.maxHeight = ""; slot.style.minHeight = ""; return; }
    var r = slot.getBoundingClientRect(), top = 18;
    rail.style.maxHeight = Math.max(320, window.innerHeight - Math.max(top, r.top) - 18) + "px";
    if (r.top < top) {
      slot.style.minHeight = rail.offsetHeight + "px";
      rail.classList.add("rail-fixed");
      rail.style.left = r.left + "px"; rail.style.width = r.width + "px"; rail.style.top = top + "px";
    } else {
      rail.classList.remove("rail-fixed");
      rail.style.left = rail.style.width = rail.style.top = ""; slot.style.minHeight = "";
    }
  }
  document.addEventListener("scroll", railFollow, { capture: true, passive: true });
  window.addEventListener("resize", function () { railFollow(); positionTabGlide(null); });
  function bind() {
    $("tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-cat]"); if (!b) return;
      activeCat = b.dataset.cat; renderTabs(); renderGrid();
      var on = $("tabs").querySelector(".tab.on");
      if (on && on.scrollIntoView) on.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); /* 모바일 6탭 자동 스크롤 */
    });
    var searchTimer, composing = false;
    function applySearch(value) {
      var next = value.trim();
      if (next === query) return;
      query = next;
      var catChanged = false;
      if (query) { genre = "전체"; situation = ""; if (activeCat === "sets") { activeCat = "all"; catChanged = true; } }
      var y = window.scrollY;
      if (catChanged) renderTabs();
      renderGrid();
      if (window.scrollY !== y) window.scrollTo(0, y);
    }
    $("q").addEventListener("compositionstart", function () { composing = true; });
    $("q").addEventListener("compositionend", function (e) {
      composing = false;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { applySearch(e.target.value); }, 120);
    });
    $("q").addEventListener("input", function (e) {
      if (composing || e.isComposing) return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { applySearch(e.target.value); }, 160);
    });
    $("sortPopular").addEventListener("click", function () {
      sortPopular = !sortPopular;
      this.classList.toggle("on", sortPopular);
      this.setAttribute("aria-pressed", sortPopular);
      this.textContent = sortPopular ? "인기순 ✓" : "인기순";
      renderGrid();
    });
    document.addEventListener("click", function (e) {
      var add = e.target.closest("[data-add]");
      if (add && !add.disabled) {
        var id = Number(add.dataset.add), prod = st.byId[id], wasIn = !!st.cart[id];
        if (wasIn) { removeFromCart(st, id); syncCartUi(); syncSlotPopShown(); return; }
        var fillSlot = slotListCat && prod && prod.cat === slotListCat && isActive(prod) &&
          !isSet(prod) && !isFree(prod) && prod.price > 0 &&
          !slotBlocked(slotListCat) && slotEmptyCount(slotListCat) > 0;
        var r = addToCart(st, id);
        if (!r.ok) { toast(r.reason === "owned" ? "이미 구매한 상품이에요." : "담을 수 없는 상품이에요."); return; }
        if (fillSlot && st.slotFreeIds.indexOf(id) < 0) st.slotFreeIds.push(id);
        gaEvent("add_to_cart", { value: prod.price, items: [{ item_id: String(id) }] });
        syncCartUi();
        if (slotListCat && prod.cat === slotListCat) {
          if (st.slotFreeIds.indexOf(id) >= 0) {
            var leftSlot = slotEmptyCount(slotListCat);
            toast(prod.name + " 무료 슬롯으로 담음 · 0원" +
              (leftSlot > 0 ? " · 무료 슬롯 " + leftSlot + "개 남음" : " · 무료 슬롯 다 채웠어요"));
            if (leftSlot <= 0) { slotListCat = null; renderSlotListBar(); }
          } else if (slotEmptyCount(slotListCat) > 0) {
            toast(prod.name + " 담음 · 무료 슬롯 " + slotEmptyCount(slotListCat) + "개 열림 · 골라 담으면 0원");
          }
        }
        maybeSlotPopup();
        return;
      }
      var bulk = e.target.closest("[data-bulk]");
      if (bulk) {
        var b = visibleBulk(st).filter(function (x) { return x.id === bulk.dataset.bulk; })[0];
        if (b && packageComplete(st, bulkIds(st, b))) removeBulk(st, b.id);
        else addBulk(st, bulk.dataset.bulk);
        syncCartUi(); return;
      }
      var det = e.target.closest("[data-detail]");
      if (det) { openDetail(Number(det.dataset.detail)); return; }
      if (e.target.closest("[data-close-detail]") || e.target.id === "detailOv") { closeDetail(); return; }
      var pkgToggle = e.target.closest("[data-pkg-toggle]");
      if (pkgToggle) {
        var pk = pkgToggle.dataset.pkgToggle;
        expandedPackages[pk] = !expandedPackages[pk];
        renderCart(); return;
      }
      var rmBulk = e.target.closest("[data-remove-bulk]");
      if (rmBulk) { removeBulk(st, rmBulk.dataset.removeBulk); syncCartUi(); return; }
      if (e.target.closest("[data-remove-legacy]")) {
        var legacy = legacySet(st);
        if (legacy) legacy.components.forEach(function (id) { removeFromCart(st, id); });
        syncCartUi(); return;
      }
      var rm = e.target.closest("[data-remove]");
      if (rm) { removeFromCart(st, Number(rm.dataset.remove)); syncCartUi(); return; }
      if (e.target.closest("#slotListBar")) { openCart(); return; }
      var slotRow = e.target.closest("[data-slot-pick]");
      if (slotRow) { openSlotPicker(slotRow.dataset.slotPick); return; }
      var slotItem = e.target.closest("[data-slot-item]");
      if (slotItem) {
        var sid = Number(slotItem.dataset.slotItem);
        var need = Math.max(0, slotPickFree ? slotEmptyCount(slotPickCat) : slotNeed(slotPickCat));
        if (slotPickSel[sid]) { delete slotPickSel[sid]; slotItem.classList.remove("sel"); }
        else if (Object.keys(slotPickSel).length < need) { slotPickSel[sid] = true; slotItem.classList.add("sel"); }
        else toast("무료 슬롯까지 " + need + "개까지 고를 수 있어요");
        return;
      }
      if (e.target.closest("#slotPickList")) { goSlotList(slotPickCat); return; }
      if (e.target.closest("#slotPickLater") || e.target.closest("[data-close-slotpick]") || e.target.id === "slotPickOv") { closeSlotOverlays(); return; }
      if (e.target.closest("#slotPickDone")) {
        var sids = Object.keys(slotPickSel).map(Number).filter(function (x) { return !isOwned(st, x); });
        if (!sids.length) { toast("담을 프리셋을 골라주세요"); return; }
        sids.forEach(function (x) {
          st.cart[x] = true;
          if (slotPickFree && st.slotFreeIds.indexOf(x) < 0) st.slotFreeIds.push(x);
        });
        closeSlotOverlays(); syncCartUi(); syncSlotPopShown();
        toast(sids.length + "개 담았어요");
        return;
      }
      if (e.target.id === "samplePrev") goSlide(sampleState.i - 1 < 0 ? sampleState.imgs.length - 1 : sampleState.i - 1, true);
      if (e.target.id === "sampleNext") goSlide(sampleState.i + 1 >= sampleState.imgs.length ? 0 : sampleState.i + 1, true);
    });
    /* carousel drag / swipe */
    var drag = null;
    document.addEventListener("pointerdown", function (e) {
      if (!e.target.closest("#carousel")) return;
      drag = { x: e.clientX, dx: 0, w: $("carousel").clientWidth || 1 };
      var track = $("sampleTrack"); if (track) track.style.transition = "none";
    });
    document.addEventListener("pointermove", function (e) {
      if (!drag) return;
      drag.dx = e.clientX - drag.x;
      var track = $("sampleTrack"); if (!track) return;
      var x = -sampleState.i * drag.w + drag.dx;
      var min = -(sampleState.imgs.length - 1) * drag.w;
      if (x > 0) x *= 0.35; else if (x < min) x = min + (x - min) * 0.35;
      track.style.transform = "translateX(" + x + "px)";
    });
    function endDrag() {
      if (!drag) return;
      var th = Math.min(70, drag.w * 0.18);
      if (drag.dx < -th) goSlide(sampleState.i + 1, true);
      else if (drag.dx > th) goSlide(sampleState.i - 1, true);
      else goSlide(sampleState.i, true);
      drag = null;
    }
    document.addEventListener("pointerup", endDrag);
    document.addEventListener("pointercancel", endDrag);
    $("clearCart").addEventListener("click", function () {
      st.cart = {}; st.slotFreeIds = []; expandedPackages = {}; slotListCat = null; slotPopShown = {}; syncCartUi(); toast("장바구니를 비웠어요");
    });
    $("doneOv").addEventListener("click", function (e) { if (e.target.id === "doneOv") resetOrder(); });
    $("cartBar").addEventListener("click", function () {
      var ids = cartIds(st);
      if (ids.length) { var t = totals(st); gaEvent("view_cart", { value: t.total, items: gaItems(ids, t.total) }); }
      openCart();
    });
    $("cartClose").addEventListener("click", closeCart);
    $("cartScrim").addEventListener("click", closeCart);
    $("codeApply").addEventListener("click", function () { submitCode($("codeInput").value); });
    $("codeInput").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); submitCode(this.value); } });
    /* GA4 form_start: 주문서 첫 입력 1회 (a5026a3에서는 GA4 자동 form_start가 담당). */
    var formStarted = false;
    function markFormStart() {
      if (formStarted) return;
      formStarted = true;
      gaEvent("form_start", {});
    }
    ["buyerEmail", "depositor", "memo"].forEach(function (id) {
      var el = $(id); if (!el) return;
      el.addEventListener("focusin", markFormStart);
      el.addEventListener("input", markFormStart);
    });
    /* GA4 guide_open: 가이드 링크 클릭(페이지 번호 포함) — a5026a3과 동일. */
    document.addEventListener("click", function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href*="guide.html"]') : null;
      if (!a) return;
      var m = /#page=(\d+)/.exec(a.getAttribute("href") || "");
      gaEvent("guide_open", { guide_page: m ? Number(m[1]) : 0 });
    });
    $("ownedCheck").addEventListener("click", submitOwned);
    ["ownedName", "ownedEmail"].forEach(function (id) {
      $(id).addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); submitOwned(); } });
    });
    $("buyNow").addEventListener("click", function () { if (orderDone) resetOrder(); else submitOrder(); });
    var mq = matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", applyTheme);
    else if (mq.addListener) mq.addListener(applyTheme);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { if ($("slotPickOv").classList.contains("open") || $("slotPopOv").classList.contains("open") || $("slotEmptyOv").classList.contains("open")) closeSlotOverlays(); else if (detailId) closeDetail(); else closeCart(); }
      if (detailId && e.key === "ArrowLeft") goSlide(sampleState.i - 1, true);
      if (detailId && e.key === "ArrowRight") goSlide(sampleState.i + 1, true);
    });
  }
  function init() {
    applyTheme(); bind();
    var links = parseDeepLinks(location.search);
    if (links.cat && TABS.some(function (t) { return t.key === links.cat; })) activeCat = links.cat;
    genre = links.genre; situation = links.situation;
    var embedded = (typeof window !== "undefined" && window.__SHOP_DATA__) || null;
    var loadData = embedded ? Promise.resolve(embedded)
      : Promise.race([
          fetch("shop-data-lite.json?t=" + Date.now(), { cache: "no-store", headers: { "Accept": "application/json" } })
            .then(function (res) { if (!res.ok) throw new Error("lite"); return res.json(); })
            .catch(function () { return fetch("/shop-data.json?t=" + Date.now(), { cache: "no-store", headers: { "Accept": "application/json" } })
              .then(function (res) { if (!res.ok) throw new Error("shop-data"); return res.json(); }); }),
          new Promise(function (_, reject) { setTimeout(function () { reject(new Error("shop-data-timeout")); }, 10000); })
        ]);
    loadData
      .then(function (data) {
        st = createState(data);
        deliveryNoticeText = st.deliveryNotice || deliveryNoticeText;
        if (st.discountNotice && st.discountNotice.title) {
          var n = $("notice");
          n.hidden = false;
          n.innerHTML = st.discountNotice.url
            ? '<a href="' + esc(st.discountNotice.url) + '">' + esc(st.discountNotice.title) + "</a>"
            : "<span>" + esc(st.discountNotice.title) + "</span>";
        }
        renderAll();
        var saved = "";
        try { saved = localStorage.getItem("sunfilm_code") || ""; } catch (e) {}
        var codeToTry = links.code || saved;
        if (codeToTry) { $("codeInput").value = normalizeCode(codeToTry); if (links.code) $("codePanel").open = true; submitCode(codeToTry, { auto: true }); }
        if (links.bulk) {
          var b = resolveBulkLink(st, links.bulk);
          activeCat = "sets";
          if (b) { addBulk(st, b.id); renderAll(); openCart(); } else renderAll();
        }
      })
      .catch(function () {
        $("grid").innerHTML = '<p class="empty">상품 정보를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.</p>';
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
