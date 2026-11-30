import { fetchLastImage, fetchTimelapse } from "./api.js";

const IMG_CLASS = "w-full h-full object-cover block bg-[#0a0f16]";
const VIDEO_CLASS = "w-full h-full object-contain block bg-[#0a0f16]";

function isSafeMediaUrl(url) {
  if (typeof url !== "string" || !url.trim()) {
    return false;
  }
  if (url.startsWith("/") && !url.startsWith("//")) {
    return true;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function createGalleryController() {
  let offset = 0;
  let cameraId = 1;
  let mode = "day";
  let resetZoomFn = () => {};

  function updateNavButtons() {
    const prevBtn = document.getElementById("prev");
    if (prevBtn) {
      prevBtn.disabled = offset === 0;
    }
  }

  function setCameraLabel(cam) {
    const labelEl =
      document.getElementById("camera_button_label") ||
      document.getElementById("camera_button");
    if (labelEl) {
      labelEl.textContent = `Camera 0${cam}`;
    }
  }

  function setTimestampText(text) {
    const tsEl = document.getElementById("timestamp");
    if (tsEl) {
      tsEl.textContent = text;
    }
  }

  function setTimelapseLoading(loading) {
    const banner = document.getElementById("timelapse_banner");
    const slideshowBtn = document.getElementById("slideshow");
    if (banner) {
      banner.classList.toggle("hidden", !loading);
    }
    if (slideshowBtn) {
      slideshowBtn.disabled = loading;
    }
  }

  function setMediaBarVisible(visible) {
    const bar = document.getElementById("camera_media_bar");
    if (bar) {
      bar.classList.toggle("hidden", !visible);
    }
  }

  async function getLatestOffset(off = offset, cam = cameraId) {
    let displayElement = document.getElementById("last_image_offset");
    if (!displayElement) {
      return;
    }

    if (displayElement.tagName === "VIDEO") {
      if (displayElement.src.startsWith("blob:")) {
        URL.revokeObjectURL(displayElement.src);
      }
      const img = document.createElement("img");
      img.id = "last_image_offset";
      img.alt = "Latest capture";
      img.className = IMG_CLASS;
      displayElement.parentNode.replaceChild(img, displayElement);
      displayElement = img;
    }
    setMediaBarVisible(true);
    resetZoomFn();

    try {
      const imageInfo = await fetchLastImage(off, cam);
      if (!isSafeMediaUrl(imageInfo?.url)) {
        throw new Error("Invalid media URL");
      }
      setTimestampText(imageInfo.timestamp || "--");
      displayElement.src = imageInfo.url;
    } catch (error) {
      console.error("Fetch error:", error.message);
      setTimestampText("ERROR LOADING IMAGE");
    } finally {
      updateNavButtons();
    }
  }

  async function getSlideshow(limit, cam = cameraId) {
    setTimelapseLoading(true);
    setTimestampText("GENERATING...");

    try {
      const blob = await fetchTimelapse(cam, limit);
      let currentElement = document.getElementById("last_image_offset");
      if (!currentElement) {
        return;
      }

      const videoUrl = URL.createObjectURL(blob);
      if (currentElement.tagName === "IMG") {
        const video = document.createElement("video");
        video.id = "last_image_offset";
        video.className = VIDEO_CLASS;
        video.controls = true;
        video.autoplay = true;
        video.playsInline = true;
        currentElement.parentNode.replaceChild(video, currentElement);
        currentElement = video;
      }

      if (currentElement.src && currentElement.src.startsWith("blob:")) {
        URL.revokeObjectURL(currentElement.src);
      }
      resetZoomFn();
      currentElement.src = videoUrl;
      currentElement.play().catch(() => {});
      setMediaBarVisible(false);
      setTimestampText("TIMELAPSE LOADED");
    } catch (error) {
      console.error("Timelapse error:", error);
      setTimestampText("TIMELAPSE ERROR");
    } finally {
      setTimelapseLoading(false);
    }
  }

  function switchCamera() {
    cameraId = cameraId >= 2 ? 1 : cameraId + 1;
    setCameraLabel(cameraId);
    offset = 0;
    getLatestOffset(offset, cameraId);
  }

  function resetToLatest() {
    offset = 0;
    getLatestOffset(0, cameraId);
  }

  function wireControls() {
    document.getElementById("next").addEventListener("click", () => {
      offset++;
      getLatestOffset(offset, cameraId);
    });

    document.getElementById("prev").addEventListener("click", () => {
      if (offset > 0) {
        offset--;
        getLatestOffset(offset, cameraId);
      }
    });

    document.getElementById("camera_button").addEventListener("click", switchCamera);

    const quickSwitchBtn = document.getElementById("cam_quick_switch");
    if (quickSwitchBtn) {
      quickSwitchBtn.addEventListener("click", switchCamera);
    }

    document.getElementById("day_week_month").addEventListener("click", () => {
      if (mode === "day") {
        mode = "week";
      } else if (mode === "week") {
        mode = "month";
      } else {
        mode = "day";
      }
      document.getElementById("day_week_month").textContent = mode;
      offset = 0;
      updateNavButtons();
    });

    document.getElementById("slideshow").addEventListener("click", () => {
      let limit = 30;
      if (mode === "week") {
        limit = 210;
      } else if (mode === "month") {
        limit = 840;
      }
      getSlideshow(limit, cameraId);
    });

    document.getElementById("timestamp").addEventListener("click", resetToLatest);

    const latestBtn = document.getElementById("cam_latest_btn");
    if (latestBtn) {
      latestBtn.addEventListener("click", resetToLatest);
    }

    setCameraLabel(cameraId);
    const pinchZoom = setupPinchZoom();
    resetZoomFn = pinchZoom ? pinchZoom.reset : () => {};
    getLatestOffset(offset, cameraId);
  }

  function setupPinchZoom() {
    const imgEl = document.getElementById("last_image_offset");
    const container = imgEl?.parentElement;
    if (!container) {
      return null;
    }

    let scale = 1;
    let panX = 0;
    let panY = 0;
    let startDist = 0;
    let startScale = 1;
    let startPanX = 0;
    let startPanY = 0;
    let dragStartX = 0;
    let dragStartY = 0;
    let isDragging = false;
    let lastTap = 0;

    function isInteractiveTarget(el) {
      return (
        el instanceof Element &&
        Boolean(el.closest("button, a, input, #timelapse_banner"))
      );
    }

    function clampPan() {
      const maxPanX = (container.clientWidth * (scale - 1)) / 2;
      const maxPanY = (container.clientHeight * (scale - 1)) / 2;
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    }

    function applyTransform() {
      const target = document.getElementById("last_image_offset");
      if (!target || target.tagName !== "IMG") {
        return;
      }
      target.style.transformOrigin = "center center";
      target.style.transform =
        scale === 1 ? "" : `translate(${panX}px, ${panY}px) scale(${scale})`;
      target.style.touchAction = scale > 1 ? "none" : "pan-y";
    }

    function resetZoom() {
      scale = 1;
      panX = 0;
      panY = 0;
      isDragging = false;
      startDist = 0;
      applyTransform();
    }

    function touchDistance(t1, t2) {
      return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    container.addEventListener(
      "touchstart",
      (e) => {
        if (isInteractiveTarget(e.target)) {
          return;
        }
        const target = document.getElementById("last_image_offset");
        if (!target || target.tagName !== "IMG") {
          return;
        }
        if (e.touches.length === 2) {
          isDragging = false;
          startDist = touchDistance(e.touches[0], e.touches[1]);
          startScale = scale;
        } else if (e.touches.length === 1) {
          const now = Date.now();
          if (now - lastTap < 300 && scale > 1) {
            resetZoom();
            lastTap = 0;
            return;
          }
          lastTap = now;
          if (scale > 1) {
            isDragging = true;
            dragStartX = e.touches[0].clientX;
            dragStartY = e.touches[0].clientY;
            startPanX = panX;
            startPanY = panY;
          }
        }
      },
      { passive: true },
    );

    container.addEventListener(
      "touchmove",
      (e) => {
        if (!isDragging && startDist === 0 && isInteractiveTarget(e.target)) {
          return;
        }
        const target = document.getElementById("last_image_offset");
        if (!target || target.tagName !== "IMG") {
          return;
        }
        if (e.touches.length === 2 && startDist > 0) {
          e.preventDefault();
          const dist = touchDistance(e.touches[0], e.touches[1]);
          scale = Math.min(4, Math.max(1, startScale * (dist / startDist)));
          if (scale === 1) {
            panX = 0;
            panY = 0;
          } else {
            clampPan();
          }
          applyTransform();
        } else if (e.touches.length === 1 && isDragging && scale > 1) {
          e.preventDefault();
          panX = startPanX + (e.touches[0].clientX - dragStartX);
          panY = startPanY + (e.touches[0].clientY - dragStartY);
          clampPan();
          applyTransform();
        }
      },
      { passive: false },
    );

    function handleTouchEnd(e) {
      if (e.touches.length < 2) {
        startDist = 0;
      }
      if (e.touches.length === 0) {
        isDragging = false;
      }
    }

    container.addEventListener("touchend", handleTouchEnd, { passive: true });
    container.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    applyTransform();
    return { reset: resetZoom };
  }

  return { wireControls };
}
