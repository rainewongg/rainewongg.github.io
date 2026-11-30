(() => {
  'use strict';

  /* ------------------------------------------------------------------
     Story timeline. Everything on screen is a pure function of the
     scroll position: `flight` runs from 0 (top of the hero) to 1 (the
     stage unpins), and each chapter owns a slice of it.
     ------------------------------------------------------------------ */

  const CHAPTERS = [
    { id: 'intro',    from: 0,     to: 0.068, code: 'LHR', label: 'WINDOW SEAT' },
    { id: 'alps',     from: 0.068, to: 0.137, code: 'GVA', label: 'THE ALPS' },
    { id: 'london',   from: 0.137, to: 0.288, code: 'LHR', label: 'LONDON' },
    { id: 'hongkong', from: 0.288, to: 0.44,  code: 'HKG', label: 'HONG KONG' },
    { id: 'food',     from: 0.44,  to: 0.58,  code: 'EAT', label: 'AT THE COUNTER', still: true },
    { id: 'ski',      from: 0.58,  to: 0.72,  code: 'SKI', label: 'ON THE SLOPES', still: true },
    { id: 'seaside',  from: 0.72,  to: 0.86,  code: 'SEA', label: 'COUNTRYSIDE & SEA', still: true },
    { id: 'japan',    from: 0.86,  to: 0.955, code: 'NRT', label: 'JAPAN', still: true },
    { id: 'epilogue', from: 0.955, to: 1.01,  code: 'NXT', label: 'NEXT STOP' },
  ];

  const VISTA_PAN = -68;                 // percent of a vista's width, per vista chapter
  const ALPS_TO_LONDON = [0.114, 0.137]; // cross-fade ramps
  const LONDON_TO_HK = [0.288, 0.311];
  const SHADE_CLOSING = [0.972, 0.997];  // flight range over which the shade comes down
  const INTRO_FADE = 0.045;
  const CUE_FADE = 0.076;
  const FIRST_CHAPTER_FLIGHT = 0.09;     // where the scroll cue takes you

  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
  const ramp = (value, [from, to]) => clamp((value - from) / (to - from));
  const round = (value) => Math.round(value * 1e4) / 1e4;
  const chapterAt = (flight) => CHAPTERS.find((c) => flight >= c.from && flight < c.to) || CHAPTERS[CHAPTERS.length - 1];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const onChange = (query, handler) => (query.addEventListener ? query.addEventListener('change', handler) : query.addListener(handler));

  const root = document.documentElement;

  /* If anything in setup or rendering throws, drop back to the plain static page. */
  let failed = false;
  const fallBack = (error) => {
    if (failed) return;
    failed = true;
    if (error) console.error(error);
    $$('.hero, .window-figure, .window, .window-tilt, .window-view, .window-wing').forEach((node) => node.removeAttribute('style'));
    const closing = $('.note-next');
    if (closing) closing.inert = false;
    root.classList.replace('js', 'no-js');
  };

  const main = () => {
    const hero = $('.hero');
    const windowEl = $('.window');
    if (!hero || !windowEl || !root.classList.contains('js')) return;

    const figure = $('.window-figure');
    const tilt = $('.window-tilt');
    const view = $('.window-view');
    const wing = $('.window-wing');
    const rail = $('.journey-rail');
    const railCode = $('.journey-code');
    const railLabel = $('.journey-chapter');
    const notes = new Map($$('[data-note]').map((el) => [el.dataset.note, el]));
    const scenes = new Map($$('[data-scene]').map((el) => [el.dataset.scene, el]));
    const closingNote = notes.get('epilogue');

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const compact = matchMedia('(max-width: 720px)');
    const finePointer = matchMedia('(pointer: fine)');

    /* Only touch the DOM when a value actually changes. */
    const written = new WeakMap();
    const setVar = (node, name, value) => {
      if (!node) return;
      const text = String(value);
      let known = written.get(node);
      if (!known) written.set(node, (known = {}));
      if (known[name] === text) return;
      known[name] = text;
      node.style.setProperty(name, text);
    };

    /* ----------------------------------------------------------------
       Window shade. Effective position = max(manual, scroll-driven),
       except that a tap or drag made while scrolling has closed the
       shade takes over until the page is next scrolled.
       ---------------------------------------------------------------- */

    const SHADE_VIEWBOX_HEIGHT = 1980;
    const SHADE_GEOMETRY_DEFAULTS = {
      '--shade-travel': 1385, '--shade-turn': 15, '--shade-pivot-x': 701.2, '--shade-pivot-y': 315.3,
      '--shade-handle-shift': 62, '--shade-lip-angle': -6.96, '--shade-handle-x': 592, '--shade-handle-y': 262.5,
    };

    let manualShade = 1;      // where the user (or the opening glide) has put it
    let scrollShade = 0;      // how far scrolling to the end has closed it
    let override = false;     // user input made inside the closing zone wins ...
    let overrideAt = 0;       // ... until scrollY moves away from here
    let settled = false;      // the opening glide has finished or been skipped
    let userTouched = false;
    let glideFrame = 0;
    let glideTimer = 0;
    let grip = null;
    let shadeClosed = null;

    const effectiveShade = () => (override ? manualShade : Math.max(manualShade, scrollShade));

    const applyShade = () => {
      const shade = effectiveShade();
      setVar(windowEl, '--shade', round(shade));
      const closed = shade > 0.5;
      if (grip && closed !== shadeClosed) {
        shadeClosed = closed;
        grip.setAttribute('aria-pressed', String(closed));
      }
    };

    const stopGlide = () => {
      cancelAnimationFrame(glideFrame);
      clearTimeout(glideTimer);
      glideFrame = 0;
    };

    const glideShade = (target, duration, done) => {
      stopGlide();
      if (reduceMotion.matches || duration <= 0 || manualShade === target) {
        manualShade = target;
        applyShade();
        if (done) done();
        return;
      }
      const start = manualShade;
      const began = performance.now();
      const finish = () => {
        glideFrame = 0;
        manualShade = target;
        applyShade();
        if (done) done();
      };
      const step = (now) => {
        const t = clamp((now - began) / duration);
        manualShade = start + (target - start) * (0.5 - 0.5 * Math.cos(Math.PI * t));
        applyShade();
        if (t < 1) glideFrame = requestAnimationFrame(step);
        else finish();
      };
      glideFrame = requestAnimationFrame(step);
      // If frames are starved (background tab, headless), still land on the target.
      glideTimer = setTimeout(() => { cancelAnimationFrame(glideFrame); finish(); }, duration + 150);
    };

    /* Called whenever the user acts on the shade. */
    const takeControl = () => {
      userTouched = true;
      settled = true;
      stopGlide();
      if (scrollShade > 0 && !override) {
        manualShade = Math.max(manualShade, scrollShade);
        override = true;
        overrideAt = window.scrollY;
      }
    };

    const toggleShade = () => {
      takeControl();
      glideShade(effectiveShade() > 0.5 ? 0 : 1, 700);
    };

    const bindShadeGrip = (button) => {
      const frame = $('.window-frame');
      let drag = null;
      grip = button;
      shadeClosed = null;
      applyShade();

      /* The drawn handle drops, turns and slides as --shade grows; mirror the CSS so a drag can follow it 1:1. */
      const readGeometry = () => {
        const style = getComputedStyle(windowEl);
        const read = (name) => {
          const value = parseFloat(style.getPropertyValue(name));
          return Number.isNaN(value) ? SHADE_GEOMETRY_DEFAULTS[name] : value;
        };
        const g = {};
        Object.keys(SHADE_GEOMETRY_DEFAULTS).forEach((name) => { g[name] = read(name); });
        return g;
      };
      const rad = (degrees) => (degrees * Math.PI) / 180;
      const handleY = (g, shade) => {
        const turn = rad(shade * g['--shade-turn']);
        const lip = rad(g['--shade-lip-angle']);
        const dx = g['--shade-handle-x'] + shade * g['--shade-handle-shift'] * Math.cos(lip) - g['--shade-pivot-x'];
        const dy = g['--shade-handle-y'] + shade * g['--shade-handle-shift'] * Math.sin(lip) - g['--shade-pivot-y'];
        return g['--shade-pivot-y'] + dx * Math.sin(turn) + dy * Math.cos(turn) + shade * g['--shade-travel'];
      };
      const shadeAt = (g, targetY) => {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 24; i += 1) {
          const mid = (low + high) / 2;
          if (handleY(g, mid) < targetY) low = mid; else high = mid;
        }
        return (low + high) / 2;
      };

      button.addEventListener('pointerdown', (event) => {
        if (event.button > 0) return;
        takeControl();
        try { button.setPointerCapture(event.pointerId); } catch (e) { /* synthetic or released pointer */ }
        const geometry = readGeometry();
        const pxPerUnit = frame.getBoundingClientRect().height / ((frame.viewBox && frame.viewBox.baseVal.height) || SHADE_VIEWBOX_HEIGHT);
        drag = { id: event.pointerId, y: event.clientY, geometry, pxPerUnit, startY: handleY(geometry, manualShade), moved: false };
      });

      button.addEventListener('pointermove', (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dy = event.clientY - drag.y;
        if (Math.abs(dy) > 4) drag.moved = true;
        if (!drag.moved) return;
        manualShade = shadeAt(drag.geometry, drag.startY + dy / drag.pxPerUnit);
        applyShade();
      });

      const endDrag = (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const tapped = !drag.moved && event.type === 'pointerup';
        drag = null;
        if (tapped) toggleShade();
      };
      button.addEventListener('pointerup', endDrag);
      button.addEventListener('pointercancel', endDrag);

      // Keyboard activation arrives as a click with no pointer (detail 0); pointer taps are handled above.
      button.addEventListener('click', (event) => {
        if (event.detail === 0) toggleShade();
      });
    };

    /* ----------------------------------------------------------------
       Render: one pass per animation frame
       ---------------------------------------------------------------- */

    const pointer = { x: 0, y: 0 };
    let frameRequest = 0;
    let activeId = null;
    let sceneOffset = 0;

    const showChapter = (chapter) => {
      activeId = chapter.id;
      notes.forEach((note, id) => note.classList.toggle('visible', id === chapter.id));
      scenes.forEach((scene, id) => scene.classList.toggle('visible', id === chapter.id));
      hero.classList.toggle('is-still', Boolean(chapter.still));
      if (closingNote) closingNote.inert = chapter.id !== 'epilogue';
      railCode.textContent = chapter.code;
      railLabel.textContent = chapter.label;
    };

    const renderFrame = () => {
      // Read layout first, then write.
      const vh = window.innerHeight;
      const heroBox = hero.getBoundingClientRect();
      const windowBox = windowEl.getBoundingClientRect();
      const pageScrollable = root.scrollHeight - vh;

      const flight = clamp(-heroBox.top / Math.max(1, heroBox.height - vh));
      const chapter = chapterAt(flight);
      const calm = reduceMotion.matches;
      const epilogue = chapter.id === 'epilogue';

      setVar(rail, '--journey-progress', `${round((pageScrollable > 0 ? clamp(window.scrollY / pageScrollable) : 0) * 100)}%`);
      if (chapter.id !== activeId) showChapter(chapter);

      // Vistas: cross-fade, and pan each one while its chapter is on screen.
      const toLondon = ramp(flight, ALPS_TO_LONDON);
      const toHongKong = ramp(flight, LONDON_TO_HK);
      const pan = (range) => (calm ? 0 : ramp(flight, range) * VISTA_PAN);
      setVar(hero, '--alps-op', epilogue ? 1 : round(1 - toLondon));
      setVar(hero, '--london-op', round(toLondon * (1 - toHongKong)));
      setVar(hero, '--hk-op', epilogue ? 0 : round(toHongKong));
      setVar(hero, '--alps-shift', `${round(pan([0, 0.137]))}%`);
      setVar(hero, '--london-shift', `${round(pan([0.137, 0.288]))}%`);
      setVar(hero, '--hk-shift', `${round(pan([0.288, 0.44]))}%`);

      // Intro copy and scroll cue fade out; the window grows on phones, then shrinks at the end.
      setVar(hero, '--intro-opacity', round(1 - clamp(flight / INTRO_FADE)));
      setVar(hero, '--intro-y', `${round(flight * -35)}px`);
      setVar(hero, '--cue-opacity', round(1 - clamp(flight / CUE_FADE)));
      hero.classList.toggle('is-away', flight >= CUE_FADE);

      const release = clamp((flight - 0.86) / 0.14);
      const introExit = compact.matches ? clamp(flight / 0.091) : 0;
      setVar(figure, '--stage-scale', calm ? 1 : round(1 + introExit * 0.18 - release * 0.14));
      setVar(figure, '--stage-x', `${calm ? 0 : round(release * -5)}%`);
      setVar(figure, '--stage-y', `${calm ? 0 : round(introExit * -24)}%`);

      // Parallax, peek tilt and wing bank.
      const px = calm ? 0 : pointer.x;
      const py = calm ? 0 : pointer.y;
      const drift = (vh / 2 - (windowBox.top - sceneOffset) - windowBox.height / 2) / vh;
      sceneOffset = calm ? 0 : drift * 9;
      setVar(windowEl, '--scene-scroll', `${round(sceneOffset)}px`);
      setVar(tilt, '--peek-x', `${round(px * 4)}deg`);
      setVar(tilt, '--peek-y', `${round(py * -3)}deg`);
      setVar(view, '--view-scroll', `${round(py * 5)}px`);
      setVar(wing, '--wing-scroll', `${calm ? 0 : round(flight * -10 + py * 4)}px`);
      setVar(wing, '--wing-bank', `${calm ? 0 : round(flight * -1.2 + px * 0.8)}deg`);

      // Shade: scrolling hands control back from a manual override, and settles a restored scroll position.
      if (override && Math.abs(window.scrollY - overrideAt) > 2) {
        override = false;
        manualShade = 0;
        stopGlide();
      }
      if (!settled && window.scrollY > 0) {
        settled = true;
        stopGlide();
        manualShade = 0;
      }
      scrollShade = ramp(flight, SHADE_CLOSING);
      applyShade();
    };

    const render = () => {
      frameRequest = 0;
      try { renderFrame(); } catch (error) { fallBack(error); }
    };

    const requestRender = () => {
      if (!frameRequest && !failed) frameRequest = requestAnimationFrame(render);
    };

    windowEl.addEventListener('pointermove', (event) => {
      if (!finePointer.matches || reduceMotion.matches) return;
      const box = windowEl.getBoundingClientRect();
      pointer.x = (event.clientX - box.left) / box.width - 0.5;
      pointer.y = (event.clientY - box.top) / box.height - 0.5;
      requestRender();
    });
    windowEl.addEventListener('pointerleave', () => {
      pointer.x = 0;
      pointer.y = 0;
      requestRender();
    });

    addEventListener('scroll', requestRender, { passive: true });
    addEventListener('resize', requestRender, { passive: true });
    addEventListener('pageshow', (event) => { if (event.persisted) requestRender(); });
    onChange(reduceMotion, requestRender);
    onChange(compact, requestRender);

    if (closingNote) closingNote.inert = true;
    renderFrame();

    /* Scroll cue: go to the first chapter, not the footer. */
    const cue = $('.scroll-cue');
    if (cue) {
      cue.addEventListener('click', (event) => {
        event.preventDefault();
        const top = hero.getBoundingClientRect().top + window.scrollY;
        const travel = hero.offsetHeight - window.innerHeight;
        window.scrollTo({ top: top + FIRST_CHAPTER_FLIGHT * travel, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      });
    }

    /* Shade: glide open once the window has loaded, unless the page is already scrolled or the user got there first. */
    const grabbed = $('.shade-grip');
    if (grabbed) bindShadeGrip(grabbed);

    const openShade = () => {
      window.setTimeout(() => {
        if (settled || userTouched) return;
        if (window.scrollY > 0) {
          settled = true;
          manualShade = 0;
          applyShade();
        } else {
          glideShade(0, 1800, () => { settled = true; });
        }
      }, 350);
    };

    let opened = false;
    const openOnce = () => {
      if (opened) return;
      opened = true;
      openShade();
    };
    if (document.readyState === 'complete') openOnce();
    else addEventListener('load', openOnce, { once: true });
    window.setTimeout(openOnce, 6000); // never leave the window shut if something is slow

    /* ----------------------------------------------------------------
       Name card
       ---------------------------------------------------------------- */

    const card = $('#business-card');
    if (card) {
      let pressedOnBackdrop = false;
      const opener = $('.card-open');
      if (opener) {
        opener.addEventListener('click', () => {
          root.classList.add('modal-open');
          card.showModal();
        });
      }
      card.addEventListener('close', () => root.classList.remove('modal-open'));
      card.addEventListener('pointerdown', (event) => { pressedOnBackdrop = event.target === card; });
      card.addEventListener('click', (event) => {
        const onBackdrop = event.target === card && pressedOnBackdrop;
        if (onBackdrop || event.target.closest('.card-close')) card.close();
      });
    }

    /* ----------------------------------------------------------------
       Attendant call button
       ---------------------------------------------------------------- */

    const callButton = $('.call-button');
    const cabinSign = $('.cabin-sign');
    const cabinFact = $('.cabin-fact');
    const CABIN_FACTS = [
      "Before aeronautical engineering, I aspired to be a dentist.",
      "A flight out of Sapporo once turned back in heavy snow. Bonus week of snow, no school.",
      "At the counter I go omakase: the chef serves whatever is freshest that day.",
      "I smile even when I’m being told off. Why so serious?",
      "I’m better at theory than at practical things.",
      "I’ve lost count of the countries I’ve visited, but my Google Maps list never ends.",
      "If the restaurant is only meh, I’d rather cook at home.",
      "I’ve skied the French Alps and most of northern Japan’s resorts, though not Niseko.",
    ];

    if (callButton && cabinSign && cabinFact) {
      let factIndex = -1;
      let signTimer = 0;
      let resetTimer = 0;
      let clearTimer = 0;
      callButton.addEventListener('click', () => {
        factIndex = (factIndex + 1) % CABIN_FACTS.length;
        callButton.classList.add('lit');
        clearTimeout(signTimer);
        clearTimeout(resetTimer);
        clearTimeout(clearTimer);
        const delay = cabinSign.classList.contains('visible') || reduceMotion.matches ? 0 : 2000;
        signTimer = setTimeout(() => {
          cabinFact.textContent = CABIN_FACTS[factIndex];
          cabinSign.classList.add('visible');
        }, delay);
        resetTimer = setTimeout(() => {
          cabinSign.classList.remove('visible');
          callButton.classList.remove('lit');
          clearTimer = setTimeout(() => { cabinFact.textContent = ''; }, 700);
        }, 7500);
      });
    }

    /* ----------------------------------------------------------------
       Footer toast
       ---------------------------------------------------------------- */

    const seriousButton = $('.serious-button');
    const toast = $('.toast');
    if (seriousButton && toast) {
      let toastTimer = 0;
      let wipeTimer = 0;
      seriousButton.addEventListener('click', () => {
        clearTimeout(toastTimer);
        clearTimeout(wipeTimer);
        toast.textContent = 'Exactly. Life’s much more fun that way.';
        toast.classList.add('visible');
        toastTimer = setTimeout(() => {
          toast.classList.remove('visible');
          wipeTimer = setTimeout(() => { toast.textContent = ''; }, 400);
        }, 3500);
      });
    }

    root.classList.add('ready');
  };

  try {
    main();
  } catch (error) {
    fallBack(error);
  }
})();
