import { fetchLastImage, fetchTimelapse } from "./api.js";

const IMG_CLASS = "rotate-180 w-full h-full object-cover block bg-[#0a0f16]";
const VIDEO_CLASS = "rotate-180 w-full h-full object-contain block bg-[#0a0f16]";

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
    getLatestOffset(offset, cameraId);
  }

  return { wireControls };
}
