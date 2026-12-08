/* ================================================================
   mdWebview — 圖片燈箱（media-lightbox.js）

   正文圖片點了全螢幕半透明放大：滑鼠滾輪／＋－鍵縮放、拖曳平移、雙擊切換、
   手機雙指捏合與雙擊、Esc 關閉。2026-12 從 app.js §6.5 原封不動搬出來
   （拆檔規則見 ARCHITECTURE.md「前端拆檔」）。

   這一塊不需要 app.js 的任何內部變數，所以直接掛到 window：
     window.openMediaLightbox(src, alt)   app.js 的正文圖片點擊委派呼叫
     window.closeMediaLightbox()
     window.zoomMediaLightbox(scale, x, y, ms) / window.resetMediaLightbox(ms)
     window.mediaLightboxState            測試用
     window.initMediaLightboxEvents()     app.js 開機時呼叫一次，綁定按鈕與手勢
   ================================================================ */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  const $ = (id) => document.getElementById(id);

  const mediaLightboxState = {
    isOpen: false,
    scale: 1,
    translateX: 0,
    translateY: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    startTranslateX: 0,
    startTranslateY: 0,
    hasMoved: false,
    pointers: new Map(), // pointerId => { x, y }
    initialPinchDist: 0,
    initialPinchScale: 1,
    initialPinchCenter: { x: 0, y: 0 },
    previousBodyOverflow: ''
  };

  const LIGHTBOX_MIN_SCALE = 0.5;
  const LIGHTBOX_MAX_SCALE = 8.0;

  function updateLightboxTransform(transitionDuration = 0) {
    const canvas = $('mediaLightboxCanvas');
    if (!canvas) return;
    if (transitionDuration > 0) {
      canvas.style.transition = `transform ${transitionDuration}ms cubic-bezier(0.2, 0, 0.2, 1)`;
    } else {
      canvas.style.transition = 'none';
    }
    canvas.style.transform = `translate3d(${mediaLightboxState.translateX}px, ${mediaLightboxState.translateY}px, 0) scale(${mediaLightboxState.scale})`;
    const scaleText = $('mediaLightboxScaleText');
    if (scaleText) {
      scaleText.textContent = `${Math.round(mediaLightboxState.scale * 100)}%`;
    }
  }

  function zoomLightboxAt(newScale, focalX, focalY, transitionDuration = 0) {
    const viewport = $('mediaLightboxViewport');
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const clampedScale = Math.max(LIGHTBOX_MIN_SCALE, Math.min(LIGHTBOX_MAX_SCALE, newScale));
    const oldScale = mediaLightboxState.scale;
    if (Math.abs(clampedScale - oldScale) < 0.001) return;

    // 焦點相對於圖片中心與位移的距離
    const fx = (typeof focalX === 'number') ? focalX : centerX;
    const fy = (typeof focalY === 'number') ? focalY : centerY;

    const dx = fx - centerX - mediaLightboxState.translateX;
    const dy = fy - centerY - mediaLightboxState.translateY;

    const ratio = clampedScale / oldScale;
    mediaLightboxState.translateX -= dx * (ratio - 1);
    mediaLightboxState.translateY -= dy * (ratio - 1);
    mediaLightboxState.scale = clampedScale;

    updateLightboxTransform(transitionDuration);
  }

  function resetLightboxZoom(transitionDuration = 240) {
    mediaLightboxState.scale = 1;
    mediaLightboxState.translateX = 0;
    mediaLightboxState.translateY = 0;
    updateLightboxTransform(transitionDuration);
  }

  function openMediaLightbox(src, altText = '') {
    const overlay = $('mediaLightboxOverlay');
    const img = $('mediaLightboxImg');
    const caption = $('mediaLightboxCaption');
    if (!overlay || !img) return;

    mediaLightboxState.isOpen = true;
    mediaLightboxState.scale = 1;
    mediaLightboxState.translateX = 0;
    mediaLightboxState.translateY = 0;
    mediaLightboxState.pointers.clear();
    mediaLightboxState.lastPinchDist = 0;
    mediaLightboxState.lastTapTime = 0;

    img.src = src;
    img.alt = altText || '';

    if (caption) {
      const cleanAlt = (altText || '').trim();
      if (cleanAlt) {
        caption.textContent = cleanAlt;
        caption.style.display = 'block';
      } else {
        caption.textContent = '';
        caption.style.display = 'none';
      }
    }

    resetLightboxZoom(0);

    // 鎖定頁面背景滾動
    mediaLightboxState.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    overlay.style.display = 'flex';
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
  }

  function closeMediaLightbox() {
    const overlay = $('mediaLightboxOverlay');
    if (!overlay || !mediaLightboxState.isOpen) return;

    overlay.classList.remove('open');
    overlay.style.display = 'none';
    overlay.setAttribute('aria-hidden', 'true');
    mediaLightboxState.isOpen = false;
    mediaLightboxState.pointers.clear();
    mediaLightboxState.isDragging = false;
    mediaLightboxState.lastPinchDist = 0;

    const viewport = $('mediaLightboxViewport');
    if (viewport) viewport.classList.remove('is-dragging');

    const img = $('mediaLightboxImg');
    if (img) img.src = '';

    // 恢復背景滾動
    document.body.style.overflow = mediaLightboxState.previousBodyOverflow || '';
  }

  function initMediaLightboxEvents() {
    const overlay = $('mediaLightboxOverlay');
    const viewport = $('mediaLightboxViewport');
    const backdrop = $('mediaLightboxBackdrop');
    const closeBtn = $('mediaLightboxCloseBtn');
    const zoomInBtn = $('mediaLightboxZoomInBtn');
    const zoomOutBtn = $('mediaLightboxZoomOutBtn');
    const resetBtn = $('mediaLightboxResetBtn');
    const img = $('mediaLightboxImg');
    if (!overlay || !viewport) return;

    // 關閉按鈕
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMediaLightbox();
      });
    }

    // 縮放按鈕群
    if (zoomInBtn) {
      zoomInBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        zoomLightboxAt(mediaLightboxState.scale * 1.3, undefined, undefined, 200);
      });
    }

    if (zoomOutBtn) {
      zoomOutBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        zoomLightboxAt(mediaLightboxState.scale * 0.77, undefined, undefined, 200);
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        resetLightboxZoom(220);
      });
    }

    // 滑鼠滾輪縮放 (Wheel Zoom)
    viewport.addEventListener('wheel', (e) => {
      if (!mediaLightboxState.isOpen) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1.15 : 0.87;
      zoomLightboxAt(mediaLightboxState.scale * delta, e.clientX, e.clientY, 0);
    }, { passive: false });

    // 雙擊縮放 (Double Click to Zoom 2.5x <-> 1x)
    viewport.addEventListener('dblclick', (e) => {
      if (!mediaLightboxState.isOpen) return;
      e.preventDefault();
      if (mediaLightboxState.scale <= 1.05) {
        zoomLightboxAt(2.5, e.clientX, e.clientY, 240);
      } else {
        resetLightboxZoom(240);
      }
    });

    // 指針手勢（滑鼠拖曳、單指平移、雙指捏合縮放、行動版雙擊）
    viewport.addEventListener('pointerdown', (e) => {
      if (!mediaLightboxState.isOpen) return;
      // 忽略右鍵
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      mediaLightboxState.downTarget = e.target;

      try {
        viewport.setPointerCapture(e.pointerId);
      } catch (_) {}

      mediaLightboxState.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (mediaLightboxState.pointers.size === 1) {
        mediaLightboxState.isDragging = true;
        mediaLightboxState.hasMoved = false;
        mediaLightboxState.dragStartX = e.clientX;
        mediaLightboxState.dragStartY = e.clientY;
        mediaLightboxState.startTranslateX = mediaLightboxState.translateX;
        mediaLightboxState.startTranslateY = mediaLightboxState.translateY;
        viewport.classList.add('is-dragging');
      } else if (mediaLightboxState.pointers.size === 2) {
        mediaLightboxState.isDragging = false;
        mediaLightboxState.hasMoved = true;
        const pts = Array.from(mediaLightboxState.pointers.values());
        mediaLightboxState.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        mediaLightboxState.lastPinchCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
      }
    });

    viewport.addEventListener('pointermove', (e) => {
      if (!mediaLightboxState.isOpen || !mediaLightboxState.pointers.has(e.pointerId)) return;

      mediaLightboxState.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (mediaLightboxState.pointers.size === 1 && mediaLightboxState.isDragging) {
        const dx = e.clientX - mediaLightboxState.dragStartX;
        const dy = e.clientY - mediaLightboxState.dragStartY;
        if (Math.hypot(dx, dy) > 4) {
          mediaLightboxState.hasMoved = true;
        }
        mediaLightboxState.translateX = mediaLightboxState.startTranslateX + dx;
        mediaLightboxState.translateY = mediaLightboxState.startTranslateY + dy;
        updateLightboxTransform(0);
      } else if (mediaLightboxState.pointers.size === 2) {
        const pts = Array.from(mediaLightboxState.pointers.values());
        const currDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const currCenterX = (pts[0].x + pts[1].x) / 2;
        const currCenterY = (pts[0].y + pts[1].y) / 2;

        if (mediaLightboxState.lastPinchDist) {
          const scaleDelta = currDist / mediaLightboxState.lastPinchDist;
          const panDx = currCenterX - mediaLightboxState.lastPinchCenter.x;
          const panDy = currCenterY - mediaLightboxState.lastPinchCenter.y;
          mediaLightboxState.translateX += panDx;
          mediaLightboxState.translateY += panDy;
          zoomLightboxAt(mediaLightboxState.scale * scaleDelta, currCenterX, currCenterY, 0);
        }
        mediaLightboxState.lastPinchDist = currDist;
        mediaLightboxState.lastPinchCenter = { x: currCenterX, y: currCenterY };
      }
    });

    function handlePointerUpOrCancel(e) {
      if (!mediaLightboxState.pointers.has(e.pointerId)) return;

      try {
        if (viewport.hasPointerCapture(e.pointerId)) {
          viewport.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}

      mediaLightboxState.pointers.delete(e.pointerId);

      if (mediaLightboxState.pointers.size === 0) {
        viewport.classList.remove('is-dragging');

        // 行動端雙擊 (Double Tap to Zoom 1x <-> 2.5x)
        const wasOnImg = mediaLightboxState.downTarget === img || (img && img.contains(mediaLightboxState.downTarget));
        if (!mediaLightboxState.hasMoved && wasOnImg) {
          const now = Date.now();
          if (now - (mediaLightboxState.lastTapTime || 0) < 320) {
            if (mediaLightboxState.scale <= 1.05) {
              zoomLightboxAt(2.5, e.clientX, e.clientY, 240);
            } else {
              resetLightboxZoom(240);
            }
            mediaLightboxState.lastTapTime = 0;
          } else {
            mediaLightboxState.lastTapTime = now;
          }
        } else if (!mediaLightboxState.hasMoved && mediaLightboxState.isDragging) {
          // 若點擊在背景空白處（viewport 或 backdrop），則關閉燈箱
          const wasBackground = mediaLightboxState.downTarget === viewport || mediaLightboxState.downTarget === backdrop;
          if (wasBackground) {
            closeMediaLightbox();
          }
        }
        mediaLightboxState.isDragging = false;
        mediaLightboxState.lastPinchDist = 0;
      } else if (mediaLightboxState.pointers.size === 1) {
        // 從雙指轉為單指
        const remaining = mediaLightboxState.pointers.values().next().value;
        mediaLightboxState.isDragging = true;
        mediaLightboxState.dragStartX = remaining.x;
        mediaLightboxState.dragStartY = remaining.y;
        mediaLightboxState.startTranslateX = mediaLightboxState.translateX;
        mediaLightboxState.startTranslateY = mediaLightboxState.translateY;
        mediaLightboxState.lastPinchDist = 0;
      }
    }

    viewport.addEventListener('pointerup', handlePointerUpOrCancel);
    viewport.addEventListener('pointercancel', handlePointerUpOrCancel);

    // 點擊背景遮罩關閉
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMediaLightbox();
      });
    }

    // 防止 iOS 行動端燈箱開啟時背景彈動或滾動
    overlay.addEventListener('touchmove', (e) => {
      if (mediaLightboxState.isOpen) {
        e.preventDefault();
      }
    }, { passive: false });

    // 鍵盤監聽（Esc 關閉、+ 放大、- 縮小、0 重設；帶不帶 Ctrl/⌘ 都一樣）
    // 用 window 的 capture：燈箱在最上層，按鍵只給燈箱，不會連帶關掉後面的面板或改到全站字級。
    window.addEventListener('keydown', (e) => {
      if (!mediaLightboxState.isOpen || e.altKey) return;
      let handled = true;
      if (e.key === 'Escape') {
        closeMediaLightbox();
      } else if (e.key === '+' || e.key === '=') {
        zoomLightboxAt(mediaLightboxState.scale * 1.25, undefined, undefined, 180);
      } else if (e.key === '-' || e.key === '_') {
        zoomLightboxAt(mediaLightboxState.scale * 0.8, undefined, undefined, 180);
      } else if (e.key === '0') {
        resetLightboxZoom(200);
      } else {
        handled = false;
      }
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  // 掛載到 window 供全域與測試調用
  window.openMediaLightbox = openMediaLightbox;
  window.closeMediaLightbox = closeMediaLightbox;
  window.zoomMediaLightbox = zoomLightboxAt;
  window.resetMediaLightbox = resetLightboxZoom;
  window.mediaLightboxState = mediaLightboxState;
  window.initMediaLightboxEvents = initMediaLightboxEvents;
})();
