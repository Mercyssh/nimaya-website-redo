(() => {
  const { bind } = window.Motion;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));

  /* One scroll pass for everything that follows the page (nav, pins, parallax).
     Runs inside the scroll event, which browsers fire once per frame. */
  const scrollFns = [];
  function onScroll(fn) { scrollFns.push(fn); fn(); }
  function runScroll() { scrollFns.forEach((fn) => fn()); }
  window.addEventListener("scroll", runScroll, { passive: true });
  window.addEventListener("resize", runScroll);

  // Resolves once the splash has lifted (or straight away on pages without one), so the
  // hero's entrance plays where it can be seen instead of underneath the splash.
  const pageVisible = new Promise((resolve) => {
    const splash = document.querySelector(".splash");
    if (!splash || splash.classList.contains("is-done")) return resolve();
    window.addEventListener("nimaya:splash-done", resolve, { once: true });
    setTimeout(resolve, 6500);
  });

  // Fires `fn(el)` once, the first time each element scrolls into view.
  function onceInView(els, fn, options = {}) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        fn(entry.target);
        io.unobserve(entry.target);
      }
    }, options);
    els.forEach((el) => io.observe(el));
  }

  /* ---------- Ticker (partner logos, photo carousel) ----------
     Port of Framer's Ticker: a linear Web Animation over a whole number of sets,
     at data-speed px/s (100 by default), slowed to 0.5x while hovered, paused offscreen. */
  function initTicker(root) {
    const list = root.querySelector(".ticker__list, .carousel__track");
    const items = [...list.children];
    // The CSS gap wins (it tightens on phones); data-gap is the fallback
    const gap = parseFloat(getComputedStyle(list).columnGap) || Number(root.dataset.gap) || 0;
    const speed = Number(root.dataset.speed) || 100;
    const setWidth = items.reduce((w, li) => w + li.getBoundingClientRect().width + gap, 0);
    const parent = root.clientWidth;
    if (!setWidth) return;

    const distance = setWidth + setWidth * Math.round(parent / setWidth);
    while (list.scrollWidth < distance + parent) {
      items.forEach((li) => {
        const c = li.cloneNode(true);
        c.setAttribute("aria-hidden", "true");
        list.appendChild(c);
      });
    }
    if (reduceMotion) return;

    const anim = list.animate(
      { transform: ["translateX(0px)", `translateX(${-distance}px)`] },
      { duration: (distance / speed) * 1000, iterations: Infinity, easing: "linear" }
    );
    const draggable = root.hasAttribute("data-drag");
    let dragging = false;
    if (!draggable) {
      root.addEventListener("mouseenter", () => { anim.playbackRate = 0.5; });
      root.addEventListener("mouseleave", () => { anim.playbackRate = 1; });
    } else {
      // data-drag: grab or swipe the strip sideways to move it; it carries on by itself on release
      const total = (distance / speed) * 1000;
      let startX = 0, startT = 0, moved = false;
      root.addEventListener("pointerdown", (e) => {
        if (e.button > 0) return;
        dragging = true; moved = false;
        startX = e.clientX; startT = anim.currentTime;
        anim.pause();
      });
      root.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        if (!moved && Math.abs(dx) > 4) { moved = true; root.setPointerCapture(e.pointerId); root.classList.add("is-dragging"); }
        if (!moved) return;
        anim.currentTime = (((startT - (dx / speed) * 1000) % total) + total) % total;
      });
      const end = () => {
        if (!dragging) return;
        dragging = false;
        root.classList.remove("is-dragging");
        sync();
      };
      root.addEventListener("pointerup", end);
      root.addEventListener("pointercancel", end);
      root.addEventListener("dragstart", (e) => e.preventDefault());
    }
    let inView = true;
    const sync = () => {
      if (dragging) return;
      if (inView && !document.hidden) anim.playState === "paused" && anim.play();
      else anim.playState === "running" && anim.pause();
    };
    new IntersectionObserver(([e]) => { inView = e.isIntersecting; sync(); }).observe(root);
    document.addEventListener("visibilitychange", sync);
  }

  /* ---------- Smooth scrolling ----------
     Wheel input eases toward its target instead of jumping in steps. Touch,
     keyboard and scrollbar keep native scrolling; the target resyncs from them. */
  function initSmoothScroll() {
    if (reduceMotion || !finePointer) return;
    const root = document.documentElement;
    let target = window.scrollY;
    let current = target;
    let running = false;
    let last = 0;

    function frame(now) {
      const dt = last ? Math.min(64, now - last) : 16.7;
      last = now;
      current += (target - current) * (1 - Math.pow(0.9, dt / 16.7));
      if (Math.abs(target - current) < 0.5) {
        current = target;
        running = false;
      }
      window.scrollTo(0, current);
      if (running) requestAnimationFrame(frame);
    }

    window.addEventListener("wheel", (e) => {
      if (e.ctrlKey || root.classList.contains("is-locked") || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (!running) current = target = window.scrollY;
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? window.innerHeight : 1;
      target = clamp(target + e.deltaY * unit, 0, root.scrollHeight - window.innerHeight);
      if (!running) {
        running = true;
        last = 0;
        requestAnimationFrame(frame);
      }
    }, { passive: false });
  }

  /* ---------- Reveals ----------
     Blocks fade up, titles rise line by line, photos open out of a smaller window.
     All timing lives in CSS (--ease, --t-*); JS only flips the classes. */
  function initReveal() {
    const all = [...document.querySelectorAll("[data-reveal]")];
    all.forEach((el) => {
      const d = Number(el.dataset.delay) || 0;
      if (d) el.style.setProperty("--d", `${d}s`);
    });
    if (reduceMotion) return all.forEach((el) => el.classList.add("is-in"));
    // The hero's own blocks start with the hero (initHero), not on intersection
    const els = all.filter((el) => !el.closest(".hero"));
    onceInView(els, (el) => el.classList.add("is-in"), { threshold: 0.15, rootMargin: "0px 0px -8% 0px" });
  }

  function wrapRise(el) {
    const inner = document.createElement("span");
    inner.className = "rise__in";
    inner.append(...el.childNodes);
    const outer = document.createElement("span");
    outer.className = "rise";
    outer.append(inner);
    el.append(outer);
    return outer;
  }

  // Must run before initDraw: the script words move into the new wrappers.
  function initRise() {
    const titles = [...document.querySelectorAll("h2.display")];
    titles.forEach(wrapRise);
    document.querySelectorAll(".hero__title .line").forEach((line, i) => {
      wrapRise(line).style.setProperty("--d", `${0.1 + i * 0.12}s`);
    });
    if (reduceMotion) return;
    onceInView(titles, (el) => el.classList.add("is-risen"), { rootMargin: "0px 0px -15% 0px" });
  }

  function initUnmask() {
    const els = [...document.querySelectorAll("[data-unmask]")].filter(
      (el) => !el.closest(".hero")
    );
    if (reduceMotion) return els.forEach((el) => el.classList.add("is-in"));
    onceInView(els, (el) => el.classList.add("is-in"), { threshold: 0.25 });
  }

  /* ---------- Hero entrance ----------
     Headline rises, photo opens, the script word writes, cards pop, paths draw.
     The stagger lives in CSS; this starts it once the fonts are in. */
  function initHero() {
    const [first, ...rest] = document.querySelectorAll(".hero");
    if (!first) return;
    const go = (hero) => {
      hero.classList.add("is-in");
      hero.querySelector(".hero__title")?.classList.add("is-risen");
      hero.querySelectorAll("[data-unmask], [data-reveal]").forEach((el) => el.classList.add("is-in"));
    };
    if (reduceMotion) return [first, ...rest].forEach(go);
    // The first hero plays on load; one further down (Home: the map under the landing) plays when it scrolls in
    Promise.all([document.fonts.ready, pageVisible]).then(() => {
      setTimeout(() => go(first), 60);
      onceInView(rest, go, { threshold: 0.2 });
    });
  }

  /* ---------- Cross-fading photos (data-fade="seconds") ----------
     Stacked images take turns; only runs while the figure is on screen. */
  function initFade(el) {
    const imgs = [...el.querySelectorAll(el.dataset.fadeItems || "img")];
    if (imgs.length < 2 || reduceMotion) return;
    const every = (Number(el.dataset.fade) || 4) * 1000;
    let i = 0, timer = 0, bars = [];
    if (el.hasAttribute("data-fade-bars")) {
      const box = document.createElement("div");
      box.className = "fade-bars";
      box.setAttribute("aria-hidden", "true");
      box.innerHTML = imgs.map(() => "<i></i>").join("");
      el.append(box);
      bars = [...box.children];
      el.style.setProperty("--fade-ms", `${every}ms`);
    }
    // Restart the current bar's fill from empty (a reflow between removing and adding the class)
    const paint = () => bars.forEach((b, k) => { b.classList.remove("is-on"); if (k === i) { void b.offsetWidth; b.classList.add("is-on"); } });
    const step = () => {
      imgs[i].classList.remove("is-on");
      i = (i + 1) % imgs.length;
      imgs[i].classList.add("is-on");
      paint();
    };
    new IntersectionObserver(([entry]) => {
      clearInterval(timer);
      el.classList.toggle("is-running", entry.isIntersecting);
      if (entry.isIntersecting) { paint(); timer = setInterval(step, every); }
    }).observe(el);
  }

  /* ---------- Counters ("10,000+" counts up the first time it is seen) ---------- */
  function initCounters() {
    const els = [...document.querySelectorAll("[data-count]")];
    if (reduceMotion) return;
    const fmt = (n) => Math.round(n).toLocaleString("en-IN");
    els.forEach((el) => {
      el.style.fontVariantNumeric = "tabular-nums";
      el.textContent = fmt(0) + (el.dataset.suffix || "");
    });
    onceInView(els, (el) => {
      const end = Number(el.dataset.count);
      const suffix = el.dataset.suffix || "";
      const start = performance.now();
      const tick = (now) => {
        const t = clamp((now - start) / 1600);
        el.textContent = fmt(end * (1 - Math.pow(1 - t, 4))) + suffix;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.6 });
  }

  /* ---------- Nav: compact state after the hero ---------- */
  function initNav() {
    const nav = document.querySelector(".nav");
    const hero = document.querySelector(".hero");
    onScroll(() => {
      nav.classList.toggle("is-scrolled", window.scrollY > (hero ? hero.offsetHeight : 0) - 160);
    });
  }

  /* ---------- Phones: the landing logo becomes the nav logo ----------
     Scrolling already carries the big logo up towards the bar; on the way it shrinks
     and slides left onto the bar's logo spot, then the two cross-fade. Until then the
     bar shows no logo, so there are never two on screen. */
  function initLogoHandoff() {
    const big = document.querySelector(".landing__logo");
    const navLogo = document.querySelector(".nav__logo img");
    if (!big || !navLogo) return;
    const nav = navLogo.closest(".nav");
    const phone = window.matchMedia("(max-width: 700px)");
    let from = null;
    const measure = () => {
      big.style.translate = big.style.scale = "";
      // Layout position, not the on-screen box: the entrance animations move it while they play
      let x = 0, top = 0;
      for (let el = big; el; el = el.offsetParent) { x += el.offsetLeft; top += el.offsetTop; }
      const n = navLogo.getBoundingClientRect();
      from = { x, top, h: big.offsetHeight, nx: n.left, ny: n.top, nh: n.height };
    };
    const reset = () => { big.style.translate = big.style.scale = big.style.opacity = ""; nav.style.removeProperty("--logo-in"); };
    const update = () => {
      if (!phone.matches) return reset();
      if (!from) measure();
      const travel = Math.max(1, from.top - from.ny);
      const t = Math.min(1, Math.max(0, window.scrollY / travel));
      const fade = Math.min(1, Math.max(0, (t - 0.7) / 0.3));
      if (!reduceMotion) {
        big.style.translate = `${(from.nx - from.x) * t}px 0`;
        big.style.scale = String(1 + (from.nh / from.h - 1) * t);
      }
      big.style.opacity = String(1 - fade);
      nav.style.setProperty("--logo-in", String(fade));
    };
    window.addEventListener("resize", () => { from = null; update(); });
    window.addEventListener("load", () => { from = null; update(); });
    phone.addEventListener("change", () => { from = null; update(); });
    onScroll(update);
  }

  /* ---------- Mobile menu ----------
     Below 900px the links fold into a sheet under the bar. Closes on a link,
     on Escape, or when the screen grows back past the breakpoint. */
  function initMenu() {
    const nav = document.querySelector(".nav");
    const btn = nav && nav.querySelector(".nav__toggle");
    if (!btn) return;
    const wide = window.matchMedia("(min-width: 901px)");
    const set = (open) => {
      nav.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", String(open));
      btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      document.documentElement.classList.toggle("is-locked", open);
    };
    btn.addEventListener("click", () => set(!nav.classList.contains("is-open")));
    nav.querySelectorAll(".nav__links a").forEach((a) => a.addEventListener("click", () => set(false)));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && nav.classList.contains("is-open")) { set(false); btn.focus(); }
    });
    wide.addEventListener("change", () => wide.matches && set(false));
  }

  /* ---------- Programs dropdown ----------
     Hover and focus open it in CSS; a click toggles it for touch and keyboard. */
  function initDropdown() {
    document.querySelectorAll(".nav__drop").forEach((drop) => {
      const btn = drop.querySelector(".nav__drop-btn");
      const set = (open) => {
        drop.classList.toggle("is-open", open);
        btn.setAttribute("aria-expanded", String(open));
      };
      btn.addEventListener("click", () => set(!drop.classList.contains("is-open")));
      document.addEventListener("click", (e) => { if (!drop.contains(e.target)) set(false); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
    });
  }

  /* ---------- Tabs (curriculum segments, Impact program switch) ---------- */
  function initTabs(root) {
    const tabs = [...root.querySelectorAll('[role="tab"]')].filter((t) => t.closest("[data-tabs]") === root);
    const select = (tab, focus) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      });
      root.style.setProperty("--tab-i", tabs.indexOf(tab));
      if (focus) tab.focus();
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (step) select(tabs[(i + step + tabs.length) % tabs.length], true);
      });
    });
    select(tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0]);
  }

  /* ---------- Before / after bars ----------
     Bars grow from the baseline the first time they are seen; each bar shows its
     value in a tooltip on hover or focus. */
  function initBars(root) {
    const tip = document.createElement("div");
    tip.className = "ba__tip";
    tip.setAttribute("role", "status");
    root.querySelector(".ba__rows").append(tip);
    root.querySelectorAll(".ba__bar").forEach((bar) => {
      const show = () => {
        const rows = root.querySelector(".ba__rows").getBoundingClientRect();
        const r = bar.getBoundingClientRect();
        tip.textContent = bar.dataset.tip;
        tip.style.left = `${r.right - rows.left}px`;
        tip.style.top = `${r.top - rows.top}px`;
        tip.classList.add("is-on");
      };
      const hide = () => tip.classList.remove("is-on");
      bar.tabIndex = 0;
      bar.addEventListener("pointerenter", show);
      bar.addEventListener("pointerleave", hide);
      bar.addEventListener("focus", show);
      bar.addEventListener("blur", hide);
    });
    if (reduceMotion) return root.classList.add("is-in");
    onceInView([root], (el) => el.classList.add("is-in"), { threshold: 0.3 });
  }

  /* ---------- Reach map ----------
     State outlines come from india-map-data.js, places from reach-data.js. Each place
     gets a pin; clicking it opens its card beside the pin. When a new card needs the
     space an open one is using, the older card closes (and at most three stay open).
     On narrow screens one card at a time shows in a panel under the map instead. */
  function initReachMap(root) {
    const geo = window.NIMAYA_INDIA;
    const places = window.NIMAYA_REACH;
    if (!geo || !places) return;
    // data-omit="A|B": leave those regions off this map (Home drops the islands to free the corner)
    const omit = (root.dataset.omit || "").split("|").filter(Boolean);
    const shapesOf = Object.entries(geo.states).filter(([name]) => !omit.includes(name));
    const NS = "http://www.w3.org/2000/svg";
    const assets = root.dataset.assets || "assets/";
    const GAP = 16;     // pin -> card
    const BLEED = 40;   // how far a card may hang outside the map box
    const MAX_OPEN = 1; // one place at a time: opening another closes the last, however it was opened
    const narrow = window.matchMedia("(max-width: 700px)");

    // data-hover: pins open on hover (mouse only); data-quiet: no cards open by default
    const hover = root.hasAttribute("data-hover") && finePointer;
    const quiet = root.hasAttribute("data-quiet");
    const hint = root.querySelector(".reach-map__hint");
    if (hint && !hover) hint.textContent = hint.textContent.replace(/^Hover/, "Tap");
    function hoverOpens(el, item) {
      el.addEventListener("pointerenter", () => {
        clearTimeout(item.timer);
        pauseTour(item);
        // Moving on to another place closes the last hovered one at once
        opened.filter((o) => o !== item && !o.stuck).forEach((o) => { clearTimeout(o.timer); close(o); });
        if (!narrow.matches && !isOpen(item)) open(item);
      });
      el.addEventListener("pointerleave", () => {
        // Short grace so the pointer can cross from a pin to its card or photo
        if (!item.stuck) item.timer = setTimeout(() => close(item), 120);
        resumeTour();
      });
    }

    const box = root.querySelector(".reach-map__box");
    const panel = root.querySelector(".reach-map__panel");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "reach-map__svg");
    svg.setAttribute("viewBox", `0 0 ${geo.width} ${geo.height}`);
    svg.setAttribute("aria-hidden", "true");
    const stateOf = {};
    places.forEach((p) => {
      if (p.status === "live") stateOf[p.state] = "is-active";
      else if (p.status === "new" && !stateOf[p.state]) stateOf[p.state] = "is-new";
    });
    let order = 0;
    shapesOf.forEach(([name, d], i) => {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("class", `reach-map__state ${stateOf[name] || ""}`);
      path.style.setProperty("--i", i);
      if (stateOf[name]) path.style.setProperty("--o", order++);
      svg.append(path);
    });
    /* data-holo: solid borders (a silhouette plus the state lines) with a band of
       electric pink sweeping along them, and a faint hollow copy of the silhouette
       offset behind. The silhouette is a wide stroke drawn under the fills, so only
       its outer half shows; the hollow copy is cut from a stroke with a mask. */
    if (root.hasAttribute("data-holo")) {
      const id = `reach-holo-${Math.random().toString(36).slice(2, 7)}`;
      const W = geo.width, H = geo.height;
      const shapes = shapesOf.map(([, d]) => d);
      const paths = (attrs = "") => shapes.map((d) => `<path d="${d}"${attrs}/>`).join("");
      const sweep = reduceMotion ? "" : `<animateTransform attributeName="gradientTransform" type="translate" values="${-W} ${-H}; ${W} ${H}" dur="4s" repeatCount="indefinite"/>`;
      const edges = (cls) => `<g class="reach-map__edge ${cls}" stroke="url(#${id}-sweep)">${paths(' vector-effect="non-scaling-stroke"')}</g>`;
      svg.insertAdjacentHTML("afterbegin", `
        <defs>
          <linearGradient id="${id}-sweep" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="${H}">
            <stop offset="0.42" stop-color="#412287"/>
            <stop offset="0.48" stop-color="#ce52b0"/>
            <stop offset="0.5" stop-color="#ff7bbd"/>
            <stop offset="0.52" stop-color="#ce52b0"/>
            <stop offset="0.58" stop-color="#412287"/>
            ${sweep}
          </linearGradient>
          <mask id="${id}-hollow" maskUnits="userSpaceOnUse" x="-40" y="-40" width="${W + 80}" height="${H + 80}">
            <g fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round">${paths()}</g>
            <g fill="#000">${paths()}</g>
          </mask>
        </defs>
        <g class="reach-map__ghost"><g transform="translate(14 18)"><rect x="-40" y="-40" width="${W + 80}" height="${H + 80}" mask="url(#${id}-hollow)"/></g></g>
        ${edges("reach-map__edge--outline")}`);
      svg.insertAdjacentHTML("beforeend", edges("reach-map__edge--lines"));
    }
    const layer = document.createElement("div");
    layer.className = "reach-map__layer";
    box.append(svg, layer);

    const uid = Math.random().toString(36).slice(2, 7);
    let pinIndex = 0;
    const items = places.map((place) => {
      const card = document.createElement("div");
      card.className = "reach-card";
      card.id = `reach-${uid}-${place.id}`;
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", `${place.name}, ${place.subtitle || place.state}`);
      // Hover maps close a card as the pointer leaves, so only tap maps need a close button
      card.innerHTML = `${hover ? "" : `
        <button class="reach-card__close" type="button" aria-label="Close ${place.name}">
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>`}
        <p class="reach-card__place">${place.name}<span>${place.subtitle || place.state}</span></p>
        <ul class="reach-card__lines">${place.lines.map((l) => `<li>${l.num ? `<b>${l.num}</b>` : ""}<span>${l.text}</span></li>`).join("")}</ul>
        ${place.note ? `<p class="reach-card__note">${place.note}</p>` : ""}
        ${place.partners ? `<div class="reach-card__logos">${place.partners.map((src) => `<img src="${assets}img/${src}" alt="" loading="lazy">`).join("")}</div>` : ""}
        <span class="reach-card__timer" aria-hidden="true"></span>`;
      layer.append(card);

      const pins = place.points.map(([lon, lat], k) => {
        const [x, y] = geo.project(lon, lat);
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = `reach-pin reach-pin--${place.status}${k ? " reach-pin--minor" : ""}`;
        pin.style.left = `${(x / geo.width) * 100}%`;
        pin.style.top = `${(y / geo.height) * 100}%`;
        pin.style.setProperty("--pi", pinIndex++);
        pin.setAttribute("aria-label", `${place.name}, ${place.subtitle || place.state}`);
        pin.setAttribute("aria-expanded", "false");
        pin.setAttribute("aria-controls", card.id);
        pin.innerHTML = `<span class="reach-pin__dot"></span><span class="reach-pin__tag" aria-hidden="true">${place.name}</span>`;
        layer.append(pin);
        return { pin, fx: x / geo.width, fy: y / geo.height };
      });
      const item = { place, card, pins, rect: null, stuck: false, timer: 0 };
      pins.forEach(({ pin }) => {
        pin.addEventListener("click", (e) => {
          // Hover maps: hovering already opened it, so only a keyboard press toggles
          if (hover && e.detail > 0) return;
          isOpen(item) ? close(item) : open(item);
        });
        pin.addEventListener("pointerenter", () => card.classList.add("is-hot"));
        pin.addEventListener("pointerleave", () => card.classList.remove("is-hot"));
        if (hover) hoverOpens(pin, item);
      });
      if (hover) hoverOpens(card, item);
      card.querySelector(".reach-card__close")?.addEventListener("click", () => {
        close(item);
        pins[0].pin.focus();
      });
      return item;
    });

    // Pins that land on (almost) the same spot are nudged apart so each can be hovered on its own
    const allPins = items.flatMap((i) => i.pins);
    const MIN = 30; // map units, about one pin's width
    for (let pass = 0; pass < 8; pass++) {
      allPins.forEach((a, i) => allPins.slice(i + 1).forEach((b) => {
        let dx = (b.fx - a.fx) * geo.width, dy = (b.fy - a.fy) * geo.height;
        let d = Math.hypot(dx, dy);
        if (d >= MIN) return;
        if (d < 0.01) { dx = 1; dy = 0; d = 1; }
        const push = (MIN - d) / 2;
        a.fx -= (dx / d) * push / geo.width; a.fy -= (dy / d) * push / geo.height;
        b.fx += (dx / d) * push / geo.width; b.fy += (dy / d) * push / geo.height;
      }));
    }
    allPins.forEach((p) => { p.pin.style.left = `${p.fx * 100}%`; p.pin.style.top = `${p.fy * 100}%`; });

    /* data-motion: live places joined into one route (nearest neighbour from the first),
       drawn as gentle arcs with pink pulses travelling along them */
    const motion = root.hasAttribute("data-motion");
    const route = [];
    if (motion) {
      const left = items.filter((i) => i.place.status === "live");
      const at = (i) => [i.pins[0].fx * geo.width, i.pins[0].fy * geo.height];
      if (left.length) route.push(left.shift());
      while (left.length) {
        const [x, y] = at(route[route.length - 1]);
        left.sort((a, b) => Math.hypot(at(a)[0] - x, at(a)[1] - y) - Math.hypot(at(b)[0] - x, at(b)[1] - y));
        route.push(left.shift());
      }
      const arcs = route.slice(1).map((item, i) => {
        const [x1, y1] = at(route[i]);
        const [x2, y2] = at(item);
        // Bow each arc sideways by a fifth of its length
        const cx = (x1 + x2) / 2 + (y2 - y1) * 0.2;
        const cy = (y1 + y2) / 2 - (x2 - x1) * 0.2;
        return `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      });
      const pulses = reduceMotion ? "" : arcs.map((d, i) => `
        <circle r="4" opacity="0">
          <animateMotion path="${d}" dur="2.4s" begin="${(i * 0.8).toFixed(1)}s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.8;1" dur="2.4s" begin="${(i * 0.8).toFixed(1)}s" repeatCount="indefinite"/>
        </circle>`).join("");
      svg.insertAdjacentHTML("beforeend", `<g class="reach-map__routes">${arcs.map((d) => `<path d="${d}" vector-effect="non-scaling-stroke"/>`).join("")}${pulses}</g>`);
    }

    let opened = []; // oldest first
    const isOpen = (item) => opened.includes(item);
    const overlaps = (a, b, m = 8) => a.left < b.left + b.w + m && b.left < a.left + a.w + m && a.top < b.top + b.h + m && b.top < a.top + a.h + m;

    // Card placements around a pin: the side it sits on, then which way it extends
    // ("right-down" sits right of the pin and hangs downward from it).
    const SIDES = ["right", "right-down", "right-up", "left", "left-down", "left-up",
      "bottom", "bottom-right", "bottom-left", "top", "top-right", "top-left"];
    const HANG = 26; // how far a hanging card reaches back past its pin

    function placeCard(item) {
      const W = layer.clientWidth;
      const H = layer.clientHeight;
      const w = item.card.offsetWidth;
      const h = item.card.offsetHeight;
      const px = item.pins[0].fx * W;
      const py = item.pins[0].fy * H;
      const along = { "": 0.5, down: 0, up: 1, right: 0, left: 1 };
      const rectFor = (name) => {
        const [side, dir = ""] = name.split("-");
        const k = along[dir];
        const r = side === "right" || side === "left"
          ? { left: side === "right" ? px + GAP : px - GAP - w, top: dir ? (k ? py + HANG - h : py - HANG) : py - h / 2 }
          : { top: side === "bottom" ? py + GAP : py - GAP - h, left: dir ? (k ? px + HANG - w : px - HANG) : px - w / 2 };
        // Keep it inside the map (plus a little bleed), then make sure it isn't covering its own pin
        r.left = clamp(r.left, -BLEED, W + BLEED - w);
        r.top = clamp(r.top, -BLEED, H + BLEED - h);
        const covers = px > r.left - 8 && px < r.left + w + 8 && py > r.top - 8 && py < r.top + h + 8;
        return covers ? null : { side, ...r, w, h };
      };
      const names = [item.place.side, ...SIDES].filter((s, i, a) => s && a.indexOf(s) === i);
      const options = names.map(rectFor).filter(Boolean);
      const others = opened.filter((o) => o !== item);
      // Photos that will be on show once this opens are kept clear too: its own photo above
      // all, then those of other open places, and the default photos while they're at rest
      const rectOf = ({ el }) => ({ left: el.offsetLeft, top: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
      const own = photos.filter((p) => p.item === item).map(rectOf);
      const shots = photos.filter((p) => p.item !== item && (isOpen(p.item)
        || (!exploring && !tourActive() && p.el.hasAttribute("data-default")))).map(rectOf);
      const clearOfCards = (r) => !others.some((o) => overlaps(r, o.rect));
      const clearOfOwn = (r) => !own.some((s) => overlaps(r, s));
      const pick = options.find((r) => clearOfCards(r) && clearOfOwn(r) && !shots.some((s) => overlaps(r, s)))
        || options.find((r) => clearOfCards(r) && clearOfOwn(r))
        || options.find(clearOfCards) || options[0];
      const across = pick.side === "left" || pick.side === "right";
      const card = item.card;
      card.dataset.side = pick.side;
      card.style.left = `${pick.left.toFixed(1)}px`;
      card.style.top = `${pick.top.toFixed(1)}px`;
      card.style.setProperty("--tail", `${clamp(across ? py - pick.top : px - pick.left, 18, (across ? h : w) - 18).toFixed(1)}px`);
      item.rect = pick;
    }

    function open(item) {
      const card = item.card;
      if (narrow.matches) {
        opened.forEach((o) => setOpen(o, false));
        opened = [item];
        panel.append(card);
        setOpen(item, true);
        return;
      }
      placeCard(item);
      // Make room: close open cards the new one would cover, then the oldest beyond the cap
      opened.filter((o) => o !== item && overlaps(item.rect, o.rect)).forEach(close);
      opened = opened.filter((o) => o !== item).concat(item);
      while (opened.length > MAX_OPEN) close(opened[0]);
      setOpen(item, true);
      // Raise the newest card above the others
      opened.forEach((o, i) => { o.card.style.zIndex = 4 + i; });
    }

    function close(item) {
      opened = opened.filter((o) => o !== item);
      item.stuck = false;
      setOpen(item, false);
    }

    function setOpen(item, on) {
      item.card.classList.toggle("is-open", on);
      if (!on) item.card.classList.remove("is-touring");
      item.pins.forEach(({ pin }) => pin.setAttribute("aria-expanded", String(on)));
      syncPhotos();
    }

    /* data-default photos show at rest; once the pointer is on the map, only the
       photos of open places show. Without data-default, every photo always shows. */
    let photos = [];
    let exploring = false;
    let touring = null; // the place the idle tour has open
    let inView = false, onPlace = false, tourOff = reduceMotion || !motion || !route.length;
    let tourTimer = 0, tourIndex = 0;
    const TOUR_MS = 8500; // time on each place
    root.style.setProperty("--tour-ms", `${TOUR_MS}ms`);
    function syncPhotos() {
      const picky = photos.some((p) => p.el.hasAttribute("data-default"));
      photos.forEach((p) => {
        // Default photos only stand in where there's no tour to show the places
        const on = !picky || isOpen(p.item) || (!exploring && !tourActive() && p.el.hasAttribute("data-default"));
        p.el.classList.toggle("is-hidden", !on);
        p.link?.classList.toggle("is-hidden", !on);
      });
    }

    function reset() {
      opened.slice().forEach(close);
      items.forEach((item) => {
        if (narrow.matches) panel.append(item.card);
        else layer.append(item.card);
        item.card.removeAttribute("style");
      });
      const defaults = quiet ? [] : items.filter((i) => i.place.open);
      (narrow.matches ? defaults.slice(0, 1) : defaults).forEach(open);
    }

    /* Photos pinned to places: each hangs off its place's first pin by a dotted
       leader line, and hovering (or tapping) the photo opens that place's card. */
    let drawLinks = () => {};
    photos = [...box.querySelectorAll(".reach-photo[data-place]")]
      .map((el) => ({ el, item: items.find((i) => i.place.id === el.dataset.place), link: null }))
      .filter((p) => p.item);
    if (photos.length) {
      if (hover) {
        box.addEventListener("pointerenter", () => { exploring = true; syncPhotos(); });
        box.addEventListener("pointerleave", () => { exploring = false; syncPhotos(); });
      } else {
        // Touch has no "pointer on the map": the first tap hands the map to the visitor for good,
        // so the resting photos (Haryana, Guwahati) stop showing beside the place they open
        box.addEventListener("click", () => { exploring = true; syncPhotos(); });
      }
      const links = document.createElementNS(NS, "svg");
      links.setAttribute("class", "reach-map__links");
      links.setAttribute("aria-hidden", "true");
      svg.after(links);
      photos.forEach((p) => {
        p.link = document.createElementNS(NS, "path");
        links.append(p.link);
      });
      // Measured from the rendered boxes, so lines stay attached while photos float and drift
      drawLinks = () => {
        const W = box.clientWidth;
        const H = box.clientHeight;
        const base = box.getBoundingClientRect();
        links.setAttribute("viewBox", `0 0 ${W} ${H}`);
        photos.forEach(({ el, item, link }) => {
          const px = item.pins[0].fx * W;
          const py = item.pins[0].fy * H;
          // Run to the nearest point on the photo's edge
          const r = el.getBoundingClientRect();
          const x = clamp(px, r.left - base.left, r.right - base.left);
          const y = clamp(py, r.top - base.top, r.bottom - base.top);
          link.setAttribute("d", `M${px.toFixed(1)} ${py.toFixed(1)} L${x.toFixed(1)} ${y.toFixed(1)}`);
        });
      };
      syncPhotos();
      new ResizeObserver(() => drawLinks()).observe(box);
      photos.forEach(({ el, item }) => {
        if (hover) hoverOpens(el, item);
        el.addEventListener("click", () => {
          if (!hover) item.stuck = true;
          if (!isOpen(item)) open(item);
        });
      });
    }

    let started = false;
    const start = () => {
      started = true;
      root.classList.add("is-in");
      setTimeout(reset, reduceMotion ? 0 : 1500);
      // Entrance staggers done: photos now show and hide without delay
      setTimeout(() => root.classList.add("is-settled"), reduceMotion ? 0 : 2600);
    };

    /* Idle tour (data-motion): while the map is on screen, open each place on the
       route in turn. Hovering a place (its pin, card or photo) pauses it, keeping that
       place open if the tour had it; it picks up again 3s after. A tap ends it. */
    // Phones tour too: each place's card shows in the panel under the map, its photo on the map
    function tourActive() { return !tourOff; }
    function stopTour() {
      clearTimeout(tourTimer);
      const was = touring;
      touring = null;
      if (was) close(was);
      syncPhotos();
    }
    function tourStep() {
      if (!tourActive() || !inView || onPlace) return stopTour();
      if (touring) close(touring);
      touring = route[tourIndex++ % route.length];
      open(touring);
      // The bar along the card's foot fills over the time until the next place
      touring.card.classList.add("is-touring");
      tourTimer = setTimeout(tourStep, TOUR_MS);
    }
    function tourLater(ms) { clearTimeout(tourTimer); if (tourActive()) tourTimer = setTimeout(tourStep, ms); }
    function pauseTour(item) {
      if (!tourActive()) return;
      onPlace = true;
      clearTimeout(tourTimer);
      // The hovered place now belongs to the pointer: it stays open, and closes as the pointer leaves
      if (touring === item) { item.card.classList.remove("is-touring"); touring = null; }
      else stopTour();
    }
    function resumeTour() {
      if (!tourActive()) return;
      onPlace = false;
      tourLater(3000);
    }
    if (motion) {
      // A tap (not a scroll across the map) hands the map over to the visitor
      box.addEventListener("click", (e) => {
        const touch = e.pointerType ? e.pointerType !== "mouse" : !finePointer;
        if (!touch || tourOff) return;
        tourOff = true;
        stopTour();
      });
      new IntersectionObserver(([e]) => {
        inView = e.isIntersecting;
        inView ? tourLater(2800) : stopTour();
      }, { threshold: 0.4 }).observe(root);
      narrow.addEventListener("change", () => { stopTour(); tourLater(2800); });
    }

    /* Cursor depth (data-motion, mouse only): the map, its photos and the offset
       silhouette drift by different amounts with the pointer. One loop eases the
       values and keeps the photo leader lines attached while photos move. */
    /* Each loop runs while any of the map is on screen, tracked by its own observer:
       the tour's stricter inView (40% visible) only turns true after this observer has
       already fired, so a loop tied to it would stop on its first frame and never restart. */
    let onScreen = false;
    const whileOnScreen = (tick) => {
      let raf = 0;
      const loop = () => { tick(); raf = onScreen ? requestAnimationFrame(loop) : 0; };
      new IntersectionObserver(([e]) => {
        onScreen = e.isIntersecting;
        if (onScreen && !raf) raf = requestAnimationFrame(loop);
      }).observe(root);
    };
    if (motion && finePointer && !reduceMotion) {
      let tx = 0, ty = 0, mx = 0, my = 0;
      const tick = () => {
        mx += (tx - mx) * 0.08;
        my += (ty - my) * 0.08;
        root.style.setProperty("--mx", mx.toFixed(4));
        root.style.setProperty("--my", my.toFixed(4));
        drawLinks();
      };
      window.addEventListener("pointermove", (e) => {
        tx = clamp((e.clientX / innerWidth) * 2 - 1, -1, 1);
        ty = clamp((e.clientY / innerHeight) * 2 - 1, -1, 1);
      }, { passive: true });
      whileOnScreen(tick);
    } else if (motion && !reduceMotion) {
      // No pointer: still keep leader lines attached to the floating photos
      whileOnScreen(drawLinks);
    }
    narrow.addEventListener("change", () => started && reset());
    let lastW = 0;
    new ResizeObserver(() => {
      if (!started || narrow.matches || layer.clientWidth === lastW) return;
      lastW = layer.clientWidth;
      // Re-place open cards oldest first so the same overlap rule applies
      const keep = opened.slice();
      opened = [];
      keep.forEach(open);
    }).observe(layer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && opened.length && root.contains(document.activeElement)) close(opened[opened.length - 1]);
    });
    if (reduceMotion) start();
    else pageVisible.then(() => onceInView([root], start, { threshold: 0.3 }));
  }

  /* ---------- Swipe rail (phones) ----------
     A row of cards that shows one at a time on phones: swipe the rail, or tap a pill or a dot, to change card.
     The pill labels come from each card's data-tab. The pills and dots only show on phones (CSS). */
  function initRail(rail) {
    const slides = [...rail.children];
    const make = (cls, html) => { const el = document.createElement("div"); el.className = cls; el.innerHTML = html; return el; };
    const pills = make("rail__pills", slides.map((sl) => `<button type="button" class="rail__pill">${sl.dataset.tab}</button>`).join(""));
    const dots = make("rail__dots", slides.map((sl) => `<button type="button" class="rail__dot" aria-label="${sl.dataset.tab}"></button>`).join(""));
    rail.before(pills);
    rail.after(dots);

    let active = -1, raf = 0;
    const setActive = (i) => {
      if (i === active) return;
      active = i;
      [...pills.children].forEach((b, k) => {
        b.classList.toggle("is-active", k === i);
        if (k !== i) return;
        // Keep the active pill in view without moving the page
        const c = pills.getBoundingClientRect(), r = b.getBoundingClientRect();
        if (r.left < c.left) pills.scrollBy({ left: r.left - c.left - 12, behavior: "smooth" });
        else if (r.right > c.right) pills.scrollBy({ left: r.right - c.right + 12, behavior: "smooth" });
      });
      [...dots.children].forEach((b, k) => b.classList.toggle("is-active", k === i));
    };
    // Whichever card sits nearest the middle of the rail is the active one
    const measure = () => {
      raf = 0;
      const mid = rail.scrollLeft + rail.clientWidth / 2;
      let best = 0, dist = Infinity;
      slides.forEach((sl, i) => { const d = Math.abs(sl.offsetLeft + sl.offsetWidth / 2 - mid); if (d < dist) { dist = d; best = i; } });
      setActive(best);
    };
    rail.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(measure); }, { passive: true });
    const goTo = (i) => rail.scrollTo({ left: slides[i].offsetLeft - (rail.clientWidth - slides[i].clientWidth) / 2, behavior: reduceMotion ? "auto" : "smooth" });
    [pills, dots].forEach((box) => [...box.children].forEach((b, i) => b.addEventListener("click", () => goTo(i))));
    setActive(0);
  }

  /* ---------- Meet Maya on phones ----------
     Below 1001px the diagram gives way to Maya with her jobs as photo cards on a ring around her:
     the front card sits under her, its neighbours fan out to the sides and the rest go round behind her.
     Drag or fling sideways, or tap a card or a dot, to turn the ring. */
  function initMayaDeck(root) {
    const list = root.querySelector(".maya__nodes");
    const bot = root.querySelector(".maya__bot");
    const section = root.closest("section");
    const cards = [...list.children];
    const count = cards.length;
    const mq = window.matchMedia("(max-width: 1000px)");
    const STEP = 110; // px of drag that turns the ring by one card

    const dots = document.createElement("div");
    dots.className = "maya__dots";
    dots.innerHTML = cards.map((c) => `<button type="button" class="maya__dot" aria-label="${c.querySelector(".maya__name").textContent}"></button>`).join("");
    const hint = document.createElement("p");
    hint.className = "maya__swipe";
    hint.textContent = "Swipe to see what Maya does";
    list.after(dots, hint);
    const dotEls = [...dots.children];

    let pos = 0, raf = 0, R = 150, lift = 190, on = false;
    const active = () => ((Math.round(pos) % count) + count) % count;
    const relOf = (i) => { let r = (((i - pos) % count) + count) % count; if (r > count / 2) r -= count; return r; };

    const render = () => {
      cards.forEach((el, i) => {
        const rel = relOf(i), t = (rel / count) * Math.PI * 2, c = Math.cos(t), depth = (1 - c) / 2;
        const far = Math.pow(depth, 0.7); // cards shrink quickly as they leave the front
        el.style.transform = `translate(-50%, 0) translate(${(Math.sin(t) * R).toFixed(1)}px, ${(-depth * lift).toFixed(1)}px) scale(${(1 - far * 0.62).toFixed(3)})`;
        // Only the front card is at full strength: its neighbours drop to about 45%, the ones behind Maya to under 20%
        const away = Math.abs(rel);
        el.style.filter = away > 0.01 ? `brightness(${(0.16 + 0.84 * Math.exp(-1.06 * away)).toFixed(3)})` : "";
        el.style.opacity = away > 2 ? (1 - 0.35 * Math.min(1, (away - 2) / 2)).toFixed(3) : "";
        // Maya sits at 20: the near half of the ring passes in front of her, the far half behind
        el.style.zIndex = c > 0.1 ? 30 + Math.round(c * 10) : Math.round((c + 1) * 10);
      });
      const a = active();
      dotEls.forEach((d, i) => d.classList.toggle("is-active", i === a));
    };
    const measure = () => {
      on = mq.matches;
      root.classList.toggle("is-deck", on);
      cancelAnimationFrame(raf);
      cards.forEach((el) => { el.style.minHeight = ""; if (!on) el.style.transform = el.style.filter = el.style.opacity = el.style.zIndex = ""; });
      list.style.height = "";
      if (!on) return;
      const h = Math.max(...cards.map((el) => el.offsetHeight));
      cards.forEach((el) => { el.style.minHeight = `${h}px`; });
      list.style.height = `${h}px`;
      R = Math.min(list.clientWidth * 0.46, 215);
      lift = (bot.offsetHeight || 230) * 0.86;
      // The glowing patch of the section's grid sits behind Maya
      if (section) {
        const b = bot.getBoundingClientRect();
        section.style.setProperty("--maya-glow-y", `${Math.round(b.top + b.height / 2 - section.getBoundingClientRect().top)}px`);
      }
      render();
    };
    const turnTo = (to) => {
      cancelAnimationFrame(raf);
      if (reduceMotion) { pos = to; return render(); }
      const from = pos, t0 = performance.now();
      const tick = (now) => {
        const k = Math.min(1, (now - t0) / 520);
        pos = from + (to - from) * (1 - Math.pow(1 - k, 3));
        render();
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    let dragging = false, moved = false, startX = 0, base = 0, lastX = 0, lastT = 0, vx = 0;
    list.addEventListener("pointerdown", (e) => {
      if (!on) return;
      dragging = true; moved = false;
      startX = lastX = e.clientX; lastT = performance.now(); vx = 0; base = pos;
      cancelAnimationFrame(raf);
    });
    list.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 6) { moved = true; list.setPointerCapture(e.pointerId); }
      if (!moved) return;
      pos = base - dx / STEP;
      render();
      const now = performance.now();
      if (now > lastT) vx = ((e.clientX - lastX) / (now - lastT)) * 1000;
      lastX = e.clientX; lastT = now;
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      turnTo(moved ? Math.round(pos - (vx / STEP) * 0.16) : Math.round(pos));
    };
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
    cards.forEach((el, i) => {
      el.addEventListener("click", () => { if (on && !moved) turnTo(Math.round(pos) + Math.round(relOf(i))); });
      el.addEventListener("focus", () => { if (on && !dragging) turnTo(Math.round(pos) + Math.round(relOf(i))); });
    });
    dotEls.forEach((d, i) => d.addEventListener("click", () => turnTo(Math.round(pos) + Math.round(relOf(i)))));

    mq.addEventListener("change", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("load", measure);
    if (document.fonts) document.fonts.ready.then(measure);
    measure();
  }

  /* ---------- Meet Maya ----------
     Maya in the middle, the jobs she does on a ring around her. Every job feeds what it learns into Maya
     (a line with a soft streak flowing in), Maya files it in organisational memory, and memory passes it
     on to new teammates. The outer loop is a Naari's journey: numbered steps, each matching the job Maya
     does for her there, with one bright dot going round.
     The HTML holds the copy; this places it on a 1200 x 840 canvas and draws the lines to match.
     Hover, focus or tap a job (or its journey step) to open its card. At 1000px and below the CSS turns
     the same markup into a stack of cards and none of the drawing shows. */
  function initMaya(root) {
    const W = 1200, H = 840, CX = 600, CY = 400;
    const IN = { rx: 345, ry: 238 }, OUT = { rx: 528, ry: 350 };
    const rad = (deg) => (deg * Math.PI) / 180;
    const on = (e, deg) => [CX + e.rx * Math.cos(rad(deg)), CY + e.ry * Math.sin(rad(deg))];
    const f = (n) => n.toFixed(1);
    const place = (el, [x, y]) => { el.style.setProperty("--x", `${(x / W) * 100}%`); el.style.setProperty("--y", `${(y / H) * 100}%`); };

    const nodes = [...root.querySelectorAll(".maya__node")];
    const stages = [...root.querySelectorAll(".maya__stage")];
    const again = root.querySelector(".maya__again");
    const team = root.querySelector(".maya__team");
    const memory = root.querySelector(".maya__node--memory");
    const byId = {};

    nodes.forEach((n, i) => {
      const a = +n.dataset.a, c = Math.cos(rad(a)), s = Math.sin(rad(a));
      n.xy = on(IN, a);
      n.a = a;
      byId[n.dataset.id] = n;
      n.style.setProperty("--i", i);
      n.tabIndex = 0;
      place(n, n.xy);
      // Jobs in the top half carry their name above the icon, the rest below it
      n.classList.toggle("is-up", s < -0.35);
      // Side jobs nudge their card so it clears Maya and the journey step beside them
      const card = n.querySelector(".maya__card");
      if (Math.abs(c) > 0.5) {
        if (s > 0.6) card.style.setProperty("--dx", `${c > 0 ? 40 : -40}px`); // lower sides: a little outward
        else if (s < -0.35) { card.style.setProperty("--dx", `${c > 0 ? -72 : 72}px`); card.style.setProperty("--dy", "-46px"); } // upper sides: inward and up
        else card.style.setProperty("--dx", `${c > 0 ? -50 : 50}px`); // middle sides: a little inward
      }
    });

    // Her journey: the steps sit evenly round the loop, mirrored left and right, with the closing note at the top
    const STEP = 360 / (stages.length + 1);
    stages.forEach((st, i) => place(st, on(OUT, 270 + (i + 1) * STEP)));
    place(again, on(OUT, 270));
    const teamXY = [CX, CY + OUT.ry + 46];
    place(team, teamXY);

    // A soft light streak: thick in the middle, fine at the ends. It keeps its length as it travels;
    // only its thickness swells in as it sets off and thins away as it arrives.
    const streak = (d, len, i) => {
      const dur = (len / 60 + 3 + (i % 3) * 0.9).toFixed(2), begin = (-i * 1.37).toFixed(2), rx = Math.min(34, Math.max(14, len * 0.1));
      const swell = (r) => `<animate attributeName="ry" values="0;${r};${r};0" keyTimes="0;0.25;0.75;1" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/>`;
      return `<g class="maya-svg__streak"><ellipse rx="${f(rx * 1.35)}" ry="0" fill="url(#maya-streak-haze)">${swell(8)}</ellipse><ellipse rx="${f(rx)}" ry="0" fill="url(#maya-streak-core)">${swell(2.2)}</ellipse><animateMotion path="${d}" rotate="auto" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/></g>`;
    };

    // Every job feeds Maya: a line from the job's icon to the edge of Maya (an oval round her and her name)
    const jobs = nodes.filter((n) => n !== memory);
    let spokes = "", streaks = "";
    jobs.forEach((n, i) => {
      const [x, y] = n.xy;
      const len = Math.hypot(CX - x, CY - y), ux = (CX - x) / len, uy = (CY - y) / len;
      const stop = 1 / Math.hypot(ux / 132, uy / 156);
      const d = `M${f(x + ux * 34)} ${f(y + uy * 34)} L${f(CX - ux * stop)} ${f(CY - uy * stop)}`;
      spokes += `<path class="maya-svg__spoke" d="${d}"/>`;
      streaks += streak(d, len - 34 - stop, i);
    });
    // Maya files it in memory, and memory passes it on to the new teammates
    const mayaD = `M${CX} ${CY + 156} L${CX} ${f(memory.xy[1] - 36)}`;
    const teamD = `M${CX} ${f(memory.xy[1] + 78)} L${CX} ${f(teamXY[1] - 20)}`;
    // A faint frame joins the jobs in ring order; it stays open at memory, which only connects to Maya
    const frame = "M" + [...jobs].sort((p, q) => ((p.a + 270) % 360) - ((q.a + 270) % 360)).map((n) => `${f(n.xy[0])} ${f(n.xy[1])}`).join(" L");

    // The journey loop runs clockwise from the top; arrows sit halfway between neighbours
    // (none at the bottom, where memory's line crosses)
    const loop = `M${CX} ${CY - OUT.ry} A${OUT.rx} ${OUT.ry} 0 1 1 ${CX} ${CY + OUT.ry} A${OUT.rx} ${OUT.ry} 0 1 1 ${CX} ${CY - OUT.ry}`;
    const arrows = [0.5, 1.5, 2.5, 4.5, 5.5, 6.5].map((k) => {
      const t = 270 + k * STEP;
      const [x, y] = on(OUT, t);
      const ang = (Math.atan2(OUT.ry * Math.cos(rad(t)), -OUT.rx * Math.sin(rad(t))) * 180) / Math.PI;
      return `<path class="maya-svg__arrow" d="M-5 -6 L4 0 L-5 6" transform="translate(${f(x)} ${f(y)}) rotate(${f(ang)})"/>`;
    }).join("");

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "maya-svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = `
      <defs>
        <radialGradient id="maya-streak-core"><stop offset="0" stop-color="#fff"/><stop offset="0.3" stop-color="#efe8ff"/><stop offset="0.65" stop-color="#c9b6ff" stop-opacity="0.85"/><stop offset="1" stop-color="#8f6bff" stop-opacity="0"/></radialGradient>
        <radialGradient id="maya-streak-haze"><stop offset="0" stop-color="#c9b6ff" stop-opacity="0.5"/><stop offset="0.5" stop-color="#8f6bff" stop-opacity="0.2"/><stop offset="1" stop-color="#8f6bff" stop-opacity="0"/></radialGradient>
        <marker id="maya-arrowhead" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1.5 1.5 8 5 1.5 8.5" fill="none" stroke="#c9b6ff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>
      </defs>
      <path class="maya-svg__loop" d="${loop}"/>${arrows}
      <path class="maya-svg__frame" d="${frame}"/>
      ${spokes}
      <path class="maya-svg__flow" d="${mayaD}" marker-end="url(#maya-arrowhead)"/>
      <path class="maya-svg__flow" d="${teamD}" marker-end="url(#maya-arrowhead)"/>
      ${streaks}${streak(mayaD, 60, 1)}${streak(teamD, 60, 4)}
      <circle class="maya-svg__dot" r="6"><animateMotion class="maya-svg__hero" dur="28s" begin="indefinite" repeatCount="indefinite" path="${loop}"/></circle>`;
    root.prepend(svg);
    root.classList.add("is-live");

    const verb = root.parentElement.querySelector(".maya__hint-verb");
    if (verb && !finePointer) verb.textContent = "Tap";

    // Open one job's card and light the journey steps it belongs to; everything else steps back
    let current = null;
    const setActive = (n) => {
      current = n;
      root.classList.toggle("is-focus", !!n);
      nodes.forEach((x) => x.classList.toggle("is-open", x === n));
      stages.forEach((st) => st.classList.toggle("is-lit", !!n && st.dataset.job === n.dataset.id));
      team.classList.toggle("is-lit", !!n && n === memory);
    };
    nodes.forEach((n) => {
      n.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") setActive(n); });
      n.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") setActive(null); });
      n.addEventListener("focus", () => setActive(n));
      n.addEventListener("click", (e) => { if (e.pointerType !== "mouse") setActive(current === n ? null : n); });
    });
    stages.forEach((st) => {
      const n = byId[st.dataset.job];
      st.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") setActive(n); });
      st.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") setActive(null); });
      st.addEventListener("click", (e) => { if (e.pointerType !== "mouse") setActive(current === n ? null : n); });
    });
    root.addEventListener("focusout", (e) => { if (!root.contains(e.relatedTarget)) setActive(null); });
    document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".maya__node, .maya__stage")) setActive(null); });

    if (reduceMotion) {
      root.classList.add("is-on", "is-ready");
      svg.pauseAnimations();
      return;
    }
    // Entrance once in view: Maya appears, the jobs follow one by one, the lines and the journey fade in,
    // then the dot sets off round the loop
    const hero = svg.querySelector(".maya-svg__hero");
    let started = false;
    svg.pauseAnimations();
    new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return svg.pauseAnimations();
      svg.unpauseAnimations();
      if (started) return;
      started = true;
      root.classList.add("is-on");
      setTimeout(() => hero.beginElement(), 1100);
      // Entrance done: drop its staggered delays so hover changes are instant
      setTimeout(() => root.classList.add("is-ready"), 1600);
    }, { threshold: 0.3 }).observe(root);
  }

  /* ---------- Pointer polish (mouse / trackpad only) ---------- */
  function initCursor() {
    if (!finePointer) return;
    const targets = document.querySelectorAll("[data-youtube], [data-video]");
    const cursor = document.createElement("div");
    cursor.className = "cursor";
    cursor.setAttribute("aria-hidden", "true");
    cursor.innerHTML = 'Play <svg width="10" height="12" viewBox="0 0 10 12" fill="currentColor"><path d="M0 0l10 6-10 6z"/></svg>';
    document.body.append(cursor);
    document.documentElement.classList.add("has-cursor");

    let x = 0, y = 0, cx = 0, cy = 0, raf = 0;
    // `translate`, not `transform`: `scale` would otherwise shrink the offset and the cursor would grow in from the corner
    const place = () => { cursor.style.translate = `${cx.toFixed(1)}px ${cy.toFixed(1)}px`; };
    const loop = () => {
      cx += (x - cx) * 0.22;
      cy += (y - cy) * 0.22;
      place();
      raf = Math.abs(x - cx) + Math.abs(y - cy) > 0.2 ? requestAnimationFrame(loop) : 0;
    };
    window.addEventListener("pointermove", (e) => {
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(loop);
    }, { passive: true });
    targets.forEach((t) => {
      t.addEventListener("pointerenter", (e) => {
        cx = x = e.clientX;
        cy = y = e.clientY;
        place();
        cursor.classList.add("is-on");
      });
      t.addEventListener("pointerleave", () => cursor.classList.remove("is-on"));
      t.addEventListener("click", () => cursor.classList.remove("is-on"));
    });
    /* Scrolling moves targets under a still pointer without firing pointerleave,
       so re-check what is under the last known pointer position on every scroll. */
    let inside = false;
    document.addEventListener("pointerover", () => { inside = true; }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => {
      inside = false;
      cursor.classList.remove("is-on");
    });
    onScroll(() => {
      if (!inside || document.documentElement.classList.contains("is-locked")) return;
      const el = document.elementFromPoint(x, y);
      const over = !!(el && el.closest("[data-youtube], [data-video]"));
      if (over && !cursor.classList.contains("is-on")) { cx = x; cy = y; place(); }
      cursor.classList.toggle("is-on", over);
    });
  }

  function initTilt() {
    if (!finePointer || reduceMotion) return;
    document.querySelectorAll("[data-tilt]").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        el.style.setProperty("--ry", `${(px * 7).toFixed(2)}deg`);
        el.style.setProperty("--rx", `${(-py * 7).toFixed(2)}deg`);
      });
      el.addEventListener("pointerleave", () => {
        el.style.removeProperty("--rx");
        el.style.removeProperty("--ry");
      });
    });
  }

  // Testimonial cards play a muted preview of their story on hover.
  function initPreviews() {
    if (!finePointer || reduceMotion) return;
    document.querySelectorAll(".voices__thumb[data-video]").forEach((btn) => {
      let video = null, over = false;
      // Fade the preview in only once a real frame is painted, so the card never flashes empty
      const show = () => { if (over) btn.classList.add("is-previewing"); };
      btn.addEventListener("pointerenter", () => {
        over = true;
        if (!video) {
          video = document.createElement("video");
          video.className = "voices__preview";
          video.src = btn.dataset.video;
          video.muted = true;
          video.loop = true;
          video.playsInline = true;
          video.setAttribute("aria-hidden", "true");
          btn.querySelector("img").after(video);
        }
        video.play().then(() => {
          if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(show);
          else show();
        }).catch(() => {});
      });
      btn.addEventListener("pointerleave", () => {
        over = false;
        btn.classList.remove("is-previewing");
        if (video) video.pause();
      });
    });
  }

  /* ---------- Script draw-in ----------
     Ms Madi words are written in (CSS transitions on .is-drawn) the first time
     they are mostly on screen. The parent is observed because the hidden word's
     own clip-path would keep its intersection ratio near zero. */
  function initDraw() {
    const words = [...document.querySelectorAll(".script, .voices__name")];
    if (reduceMotion) {
      words.forEach((w) => w.classList.add("is-drawn"));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.__drawWord.classList.add("is-drawn");
        io.unobserve(entry.target);
      }
    }, { threshold: 0.6 });
    words.forEach((w) => {
      w.parentElement.__drawWord = w;
      io.observe(w.parentElement);
    });
  }

  /* ---------- Motifs ----------
     data-twinkle / data-float get staggered timings, data-draw paths are drawn
     the first time their container scrolls in, data-parallax="N" drifts up to N px. */
  function initMotifs() {
    document.querySelectorAll("[data-twinkle]").forEach((el) => {
      el.style.setProperty("--dur", `${(2.4 + Math.random() * 2.4).toFixed(2)}s`);
      el.style.setProperty("--delay", `${(-Math.random() * 4).toFixed(2)}s`);
    });
    document.querySelectorAll("[data-float]").forEach((el, i) => {
      el.style.setProperty("--dur", `${4 + (i % 3)}s`);
      el.style.setProperty("--delay", `${(-i * 1.3).toFixed(1)}s`);
    });

    const paths = [...document.querySelectorAll("[data-draw]")];
    if (reduceMotion) {
      paths.forEach((p) => p.classList.add("is-drawn"));
      return;
    }
    // Observe the container: a fully clipped path never reports as intersecting
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.__drawPaths.forEach((p) => p.classList.add("is-drawn"));
        io.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -20% 0px" });
    paths.forEach((p) => {
      const box = p.parentElement;
      (box.__drawPaths ||= []).push(p);
      io.observe(box);
    });

    const drifting = [...document.querySelectorAll("[data-parallax]")];
    const boost = 2.2; // scales every data-parallax distance
    onScroll(() => {
      const vh = window.innerHeight;
      for (const el of drifting) {
        const r = el.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) continue;
        const p = Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / (vh / 2 + r.height / 2)));
        el.style.setProperty("--py", `${(-p * Number(el.dataset.parallax) * boost).toFixed(1)}px`);
      }
    });
  }

  /* ---------- Media overlays (YouTube + uploaded video) ---------- */
  function openOverlay(frame) {
    const backdrop = document.createElement("div");
    backdrop.className = "overlay";
    document.body.append(backdrop, frame);
    document.documentElement.classList.add("is-locked");
    // Next frame, so the closed state paints first and the open state transitions in
    requestAnimationFrame(() => requestAnimationFrame(() => {
      backdrop.classList.add("is-open");
      frame.classList.add("is-open");
    }));

    let closing = false;
    function close() {
      if (closing) return;
      closing = true;
      document.removeEventListener("keydown", onKey);
      const media = frame.querySelector("video");
      if (media) media.pause();
      backdrop.classList.remove("is-open");
      frame.classList.remove("is-open");
      setTimeout(() => {
        backdrop.remove();
        frame.remove();
        document.documentElement.classList.remove("is-locked");
      }, reduceMotion ? 0 : 450);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    backdrop.addEventListener("click", close);
    frame.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    document.addEventListener("keydown", onKey);
  }

  function initOverlays() {
    document.querySelectorAll("[data-youtube]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const frame = document.createElement("div");
        frame.className = "overlay__frame overlay__frame--youtube";
        const iframe = document.createElement("iframe");
        iframe.src = `https://www.youtube.com/embed/${btn.dataset.youtube}?autoplay=1&rel=0`;
        iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
        iframe.allowFullscreen = true;
        iframe.title = btn.getAttribute("aria-label") || "Video";
        frame.append(iframe);
        openOverlay(frame);
      });
    });

    // Job descriptions: each "View job description" button opens its <template> in a sheet
    document.querySelectorAll("[data-jd]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const frame = document.createElement("div");
        frame.className = "overlay__frame overlay__frame--sheet";
        frame.append(document.getElementById(btn.dataset.jd).content.cloneNode(true));
        openOverlay(frame);
        // Opened from the keyboard (no pointer clicks): move focus into the sheet
        if (e.detail === 0) frame.querySelector("[data-close]")?.focus({ preventScroll: true });
      });
    });

    document.querySelectorAll("[data-video]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const frame = document.createElement("div");
        frame.className = "overlay__frame overlay__frame--video";
        const video = document.createElement("video");
        video.src = btn.dataset.video;
        video.controls = true;
        video.loop = true;
        video.playsInline = true;
        video.volume = 0.4;
        frame.append(video);
        openOverlay(frame);
        video.play().catch(() => {});
      });
    });
  }

  // In-page links glide to their section instead of jumping
  function initAnchors() {
    document.querySelectorAll('a[href^="#"]').forEach((a) => {
      const target = document.querySelector(a.getAttribute("href"));
      if (!target) return;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const top = target.getBoundingClientRect().top + window.scrollY - (document.querySelector(".nav")?.offsetHeight || 0);
        window.scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" });
      });
    });
  }

  /* ---------- Who Is This For ----------
     With both lists side by side, every trait box takes the tallest one's height so the columns line up */
  function initWhoTraits() {
    const lists = [...document.querySelectorAll(".who__list")];
    const traits = lists.flatMap((l) => [...l.children]);
    if (lists.length < 2) return;
    const sync = () => {
      traits.forEach((t) => { t.style.minHeight = ""; });
      const [a, b] = lists.map((l) => l.getBoundingClientRect());
      if (Math.abs(a.top - b.top) > a.height) return; // stacked: nothing to match
      const h = Math.max(...traits.map((t) => t.offsetHeight));
      traits.forEach((t) => { t.style.minHeight = `${h}px`; });
    };
    window.addEventListener("resize", sync);
    window.addEventListener("load", sync);
    if (document.fonts) document.fonts.ready.then(sync);
    sync();
  }

  /* ---------- Program cards ----------
     Side by side, both programs' fact boxes take the taller set's height so their tops and bottoms line up */
  function initProgramFacts() {
    const lists = [...document.querySelectorAll(".programs__cards .program__facts")];
    if (lists.length < 2) return;
    const sync = () => {
      lists.forEach((l) => { l.style.minHeight = ""; });
      const tops = lists.map((l) => l.closest(".program").getBoundingClientRect().top);
      if (Math.abs(tops[0] - tops[1]) > 2) return; // stacked: nothing to match
      const h = Math.max(...lists.map((l) => l.offsetHeight));
      lists.forEach((l) => { l.style.minHeight = `${h}px`; });
    };
    window.addEventListener("resize", sync);
    window.addEventListener("load", sync);
    if (document.fonts) document.fonts.ready.then(sync);
    sync();
  }

  /* ---------- Boot ---------- */
  function boot() {
    initProgramFacts();
    initWhoTraits();
    initOverlays();
    document.querySelectorAll("[data-ticker]").forEach(initTicker);
    initRise(); // before initDraw: script words move into the rise wrappers
    initDraw();
    initMotifs();
    initReveal();
    initUnmask();
    initHero();
    document.querySelectorAll("[data-fade]").forEach(initFade);
    initCounters();
    initNav();
    initLogoHandoff();
    initMenu();
    initDropdown();
    document.querySelectorAll("[data-tabs]").forEach(initTabs);
    document.querySelectorAll("[data-bars]").forEach(initBars);
    document.querySelectorAll("[data-reach-map]").forEach(initReachMap);
    document.querySelectorAll("[data-maya]").forEach(initMaya);
    document.querySelectorAll("[data-maya]").forEach(initMayaDeck);
    document.querySelectorAll("[data-rail]").forEach(initRail);
    initSmoothScroll();
    initCursor();
    initTilt();
    initPreviews();
    initAnchors();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
