const STORAGE_KEY = "camera-presence-events";
const DETECTION_INTERVAL_MS = 1200;
const FRAME_SAMPLE_WIDTH = 160;
const FRAME_SAMPLE_HEIGHT = 120;
const SIGNATURE_WIDTH = 16;
const SIGNATURE_HEIGHT = 12;
const PERSON_SCORE_THRESHOLD = 0.55;
const BACKGROUND_MATCH_THRESHOLD = 0.075;
const BACKGROUND_PRESENCE_THRESHOLD = 0.14;
const MOTION_PRESENCE_THRESHOLD = 0.085;
const BACKGROUND_CAPTURE_STABLE_MS = 1800;
const PRESENT_HOLD_MS = 3000;
const ABSENT_CONFIRM_MS = 2200;
const BACKGROUND_BLEND_RATIO = 0.08;

const startButton = document.getElementById("startButton");
const stopButton = document.getElementById("stopButton");
const clearButton = document.getElementById("clearButton");
const exportButton = document.getElementById("exportButton");
const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const overlay = document.getElementById("overlay");
const hintText = document.getElementById("hintText");
const engineBadge = document.getElementById("engineBadge");
const recordingStartedText = document.getElementById("recordingStartedText");
const recordingElapsedText = document.getElementById("recordingElapsedText");
const presentDurationText = document.getElementById("presentDurationText");
const presentPercentText = document.getElementById("presentPercentText");
const presentBar = document.getElementById("presentBar");
const absentDurationText = document.getElementById("absentDurationText");
const absentPercentText = document.getElementById("absentPercentText");
const absentBar = document.getElementById("absentBar");
const logList = document.getElementById("logList");

const CAMERA_UI_MESSAGES = {
  idle: {
    overlay: "카메라 시작을 눌러주세요.",
    hint: "카메라를 시작하면 행동 상태를 기록합니다.",
  },
  loading: {
    overlay: "감지 엔진을 준비하는 중입니다.",
    hint: "카메라를 연결하고 감지 엔진을 준비하는 중입니다.",
  },
  active: {
    overlay: "",
    hint: "지금 행동을 기록 중입니다. 영상은 기록에 남지 않습니다.",
  },
  stopped: {
    overlay: "카메라가 중지되었습니다. 다시 시작하려면 버튼을 눌러주세요.",
    hint: "기록이 중지되었습니다. 다시 시작하면 행동 상태 기록을 재개합니다.",
  },
};

let stream = null;
let timerId = null;
let summaryTimerId = null;
let lastStatus = null;
let detector = null;
let detectionEngine = "대기 중";
let logs = loadLogs();
let personDetectorModel = null;
let modelLoadPromise = null;
let previousSignature = null;
let backgroundSignature = null;
let backgroundStableSince = null;
let absentCandidateSince = null;
let lastHumanEvidenceAt = 0;

renderLogs();
syncSummary();
setCameraUiState("idle");

startButton.addEventListener("click", startCamera);
stopButton.addEventListener("click", stopCamera);
clearButton.addEventListener("click", clearLogs);
exportButton.addEventListener("click", exportLogs);
window.addEventListener("beforeunload", cleanupStream);

async function startCamera() {
  if (stream) {
    return;
  }

  if (!canUseCameraInCurrentContext()) {
    setCameraUiState("idle", getCameraContextErrorMessage());
    return;
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });

    video.srcObject = stream;
    await video.play();
    setCameraUiState("loading");
    await setupDetector();

    setCameraUiState("active");
    startButton.disabled = true;
    stopButton.disabled = false;

    recordStatus("camera_started", {
      detail: `카메라 연결 완료 (${detectionEngine})`,
    });

    startSummaryTimer();
    runDetection();
    timerId = window.setInterval(runDetection, DETECTION_INTERVAL_MS);
  } catch (error) {
    console.error(error);
    const message =
      error.name === "NotAllowedError"
        ? "카메라 권한이 거부되었습니다. 브라우저 권한을 허용해 주세요."
        : "카메라를 시작하지 못했습니다. 다른 앱이 카메라를 사용 중인지 확인해 주세요.";
    setCameraUiState("idle", message);
  }
}

async function setupDetector() {
  if ("FaceDetector" in window) {
    detector = new window.FaceDetector({
      fastMode: true,
      maxDetectedFaces: 1,
    });
  } else {
    detector = null;
  }

  personDetectorModel = await loadPersonDetector();
  detectionEngine = getDetectionEngineLabel();
  engineBadge.textContent = detectionEngine;
  engineBadge.classList.remove("muted");
}

async function runDetection() {
  if (!stream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    return;
  }

  const signature = captureFrameSignature();
  const status = await resolvePresence(signature);
  updatePresence(status);
}

async function detectFace() {
  try {
    const faces = await detector.detect(video);
    return faces.length > 0;
  } catch (error) {
    console.warn("얼굴 감지 실패, 움직임 감지로 전환합니다.", error);
    detector = null;
    detectionEngine = getDetectionEngineLabel();
    engineBadge.textContent = detectionEngine;
    return false;
  }
}

async function detectPerson() {
  if (!personDetectorModel) {
    return false;
  }

  try {
    const predictions = await personDetectorModel.detect(video, 6);
    return predictions.some(
      (prediction) =>
        prediction.class === "person" &&
        prediction.score >= PERSON_SCORE_THRESHOLD,
    );
  } catch (error) {
    console.warn("사람 감지 모델 실행에 실패했습니다.", error);
    personDetectorModel = null;
    modelLoadPromise = null;
    detectionEngine = getDetectionEngineLabel();
    engineBadge.textContent = detectionEngine;
    return false;
  }
}

function captureFrameSignature() {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const blockWidth = FRAME_SAMPLE_WIDTH / SIGNATURE_WIDTH;
  const blockHeight = FRAME_SAMPLE_HEIGHT / SIGNATURE_HEIGHT;
  const signature = new Float32Array(SIGNATURE_WIDTH * SIGNATURE_HEIGHT * 3);

  canvas.width = FRAME_SAMPLE_WIDTH;
  canvas.height = FRAME_SAMPLE_HEIGHT;
  context.drawImage(video, 0, 0, FRAME_SAMPLE_WIDTH, FRAME_SAMPLE_HEIGHT);

  const frame = context.getImageData(
    0,
    0,
    FRAME_SAMPLE_WIDTH,
    FRAME_SAMPLE_HEIGHT,
  ).data;

  for (let blockY = 0; blockY < SIGNATURE_HEIGHT; blockY += 1) {
    for (let blockX = 0; blockX < SIGNATURE_WIDTH; blockX += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let pixelCount = 0;

      for (
        let pixelY = blockY * blockHeight;
        pixelY < (blockY + 1) * blockHeight;
        pixelY += 1
      ) {
        for (
          let pixelX = blockX * blockWidth;
          pixelX < (blockX + 1) * blockWidth;
          pixelX += 1
        ) {
          const index = (pixelY * FRAME_SAMPLE_WIDTH + pixelX) * 4;
          red += frame[index];
          green += frame[index + 1];
          blue += frame[index + 2];
          pixelCount += 1;
        }
      }

      const signatureIndex = (blockY * SIGNATURE_WIDTH + blockX) * 3;
      signature[signatureIndex] = red / pixelCount / 255;
      signature[signatureIndex + 1] = green / pixelCount / 255;
      signature[signatureIndex + 2] = blue / pixelCount / 255;
    }
  }

  return signature;
}

async function resolvePresence(signature) {
  const now = Date.now();
  const faceDetected = detector ? await detectFace() : false;
  const personDetected = await detectPerson();
  const motionDiff = previousSignature
    ? compareSignatures(signature, previousSignature)
    : 0;
  const backgroundDiff = backgroundSignature
    ? compareSignatures(signature, backgroundSignature)
    : null;

  if (faceDetected || personDetected) {
    lastHumanEvidenceAt = now;
    absentCandidateSince = null;
    backgroundStableSince = null;
    previousSignature = signature;
    return "present";
  }

  const similarToBackground =
    backgroundDiff !== null && backgroundDiff <= BACKGROUND_MATCH_THRESHOLD;
  const farFromBackground =
    backgroundDiff !== null && backgroundDiff >= BACKGROUND_PRESENCE_THRESHOLD;
  const strongMotion = motionDiff >= MOTION_PRESENCE_THRESHOLD;

  if (farFromBackground || strongMotion) {
    lastHumanEvidenceAt = now;
    absentCandidateSince = null;
    backgroundStableSince = null;
    previousSignature = signature;
    return "present";
  }

  if (!backgroundSignature || similarToBackground) {
    if (!backgroundStableSince) {
      backgroundStableSince = now;
    }

    if (now - backgroundStableSince >= BACKGROUND_CAPTURE_STABLE_MS) {
      learnBackgroundSignature(signature);
    }
  } else {
    backgroundStableSince = null;
  }

  if (backgroundSignature && similarToBackground) {
    if (now - lastHumanEvidenceAt >= PRESENT_HOLD_MS) {
      absentCandidateSince ??= now;

      if (now - absentCandidateSince >= ABSENT_CONFIRM_MS) {
        previousSignature = signature;
        return "absent";
      }
    }
  } else {
    absentCandidateSince = null;
  }

  previousSignature = signature;

  if (lastStatus) {
    return lastStatus;
  }

  return "absent";
}

function updatePresence(status) {
  if (lastStatus === status) {
    syncSummary();
    return;
  }

  lastStatus = status;

  recordStatus(status, {
    detail:
      status === "present"
        ? "사람이 카메라 앞에 감지되었습니다."
        : "사람이 카메라 앞에 보이지 않습니다.",
  });
}

function stopCamera() {
  if (!stream) {
    return;
  }

  recordStatus("camera_stopped", { detail: "카메라 연결을 중지했습니다." });
  cleanupStream();
  setCameraUiState("stopped");
}

function cleanupStream() {
  if (timerId) {
    window.clearInterval(timerId);
    timerId = null;
  }

  stopSummaryTimer();

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  if (video.srcObject) {
    video.srcObject = null;
  }

  previousSignature = null;
  backgroundStableSince = null;
  absentCandidateSince = null;
  lastHumanEvidenceAt = 0;
  lastStatus = null;
  detector = null;
  detectionEngine = "대기 중";
  engineBadge.textContent = "감지 엔진 대기 중";
  engineBadge.classList.add("muted");
  startButton.disabled = false;
  stopButton.disabled = true;
  syncSummary();
}

function recordStatus(type, extra = {}) {
  const entry = {
    id: crypto.randomUUID(),
    type,
    detail: extra.detail ?? "",
    timestamp: new Date().toISOString(),
    engine: detectionEngine,
  };

  logs = [entry, ...logs];
  persistLogs();
  renderLogs();
  syncSummary();
}

function renderLogs() {
  if (logs.length === 0) {
    logList.innerHTML = '<li class="empty">아직 기록이 없습니다.</li>';
    return;
  }

  logList.innerHTML = logs
    .map((entry) => {
      const stateLabel = getTypeLabel(entry.type);
      const stateClass =
        entry.type === "present"
          ? "present"
          : entry.type === "absent"
            ? "absent"
            : "info";

      return `
        <li class="log-item">
          <div>
            <div class="state-pill ${stateClass}">${stateLabel}</div>
            <p class="log-meta">${entry.detail || "-"}</p>
          </div>
          <div class="log-meta">
            <div>${formatTimestamp(entry.timestamp)}</div>
            <div>${entry.engine || "-"}</div>
          </div>
        </li>
      `;
    })
    .join("");
}

function syncSummary() {
  const sessionSummary = getLatestSessionSummary();
  const presentRatio = sessionSummary?.presentRatio ?? 0;
  const absentRatio = sessionSummary?.absentRatio ?? 0;

  recordingStartedText.textContent = sessionSummary
    ? formatTimestamp(sessionSummary.startedAt)
    : "-";
  recordingElapsedText.textContent = formatDuration(
    sessionSummary?.elapsedMs ?? 0,
  );
  presentDurationText.textContent = formatDuration(
    sessionSummary?.presentMs ?? 0,
  );
  absentDurationText.textContent = formatDuration(
    sessionSummary?.absentMs ?? 0,
  );
  presentPercentText.textContent = formatPercent(presentRatio);
  absentPercentText.textContent = formatPercent(absentRatio);
  presentBar.style.width = `${presentRatio}%`;
  absentBar.style.width = `${absentRatio}%`;
}

function clearLogs() {
  logs = [];
  persistLogs();
  renderLogs();
  syncSummary();
}

function exportLogs() {
  const blob = new Blob([JSON.stringify(logs, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `presence-log-${new Date().toISOString()}.json`;
  link.click();

  URL.revokeObjectURL(url);
}

function persistLogs() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
}

function loadLogs() {
  try {
    const savedValue = localStorage.getItem(STORAGE_KEY);
    return savedValue ? JSON.parse(savedValue) : [];
  } catch (error) {
    console.warn("저장된 로그를 불러오지 못했습니다.", error);
    return [];
  }
}

function formatTimestamp(value) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value));
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function formatPercent(value) {
  return `${Math.round(value)}%`;
}

function getTypeLabel(type) {
  switch (type) {
    case "present":
      return "사람 있음";
    case "absent":
      return "사람 없음";
    case "camera_started":
      return "카메라 시작";
    case "camera_stopped":
      return "카메라 중지";
    default:
      return type;
  }
}

function canUseCameraInCurrentContext() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return false;
  }

  if (window.isSecureContext) {
    return true;
  }

  const hostname = location.hostname.replace(/^\[|\]$/g, "");
  const loopbackHosts = new Set([
    "localhost",
    "127.0.0.1",
    "::",
    "::1",
    "0.0.0.0",
  ]);
  return loopbackHosts.has(hostname);
}

function getCameraContextErrorMessage() {
  return [
    "카메라 접근이 가능한 주소가 아닙니다.",
    "브라우저에서 http://localhost:8080 또는 HTTPS 주소로 접속해 주세요.",
  ].join(" ");
}

async function loadPersonDetector() {
  if (personDetectorModel) {
    return personDetectorModel;
  }

  if (modelLoadPromise) {
    return modelLoadPromise;
  }

  if (!window.cocoSsd?.load) {
    return null;
  }

  modelLoadPromise = window.cocoSsd
    .load({ base: "lite_mobilenet_v2" })
    .then((model) => {
      personDetectorModel = model;
      return model;
    })
    .catch((error) => {
      console.warn("사람 감지 모델을 불러오지 못했습니다.", error);
      return null;
    })
    .finally(() => {
      modelLoadPromise = null;
    });

  return modelLoadPromise;
}

function getDetectionEngineLabel() {
  const parts = [];

  if (detector) {
    parts.push("얼굴");
  }

  if (personDetectorModel) {
    parts.push("사람");
  }

  parts.push("배경 비교");

  return parts.join(" + ");
}

function compareSignatures(source, target) {
  let totalDiff = 0;

  for (let index = 0; index < source.length; index += 1) {
    totalDiff += Math.abs(source[index] - target[index]);
  }

  return totalDiff / source.length;
}

function learnBackgroundSignature(signature) {
  if (!backgroundSignature) {
    backgroundSignature = new Float32Array(signature);
    return;
  }

  for (let index = 0; index < signature.length; index += 1) {
    backgroundSignature[index] =
      backgroundSignature[index] * (1 - BACKGROUND_BLEND_RATIO) +
      signature[index] * BACKGROUND_BLEND_RATIO;
  }
}

function startSummaryTimer() {
  stopSummaryTimer();
  summaryTimerId = window.setInterval(syncSummary, 1000);
}

function stopSummaryTimer() {
  if (!summaryTimerId) {
    return;
  }

  window.clearInterval(summaryTimerId);
  summaryTimerId = null;
}

function getLatestSessionSummary() {
  const chronologicalLogs = [...logs].sort(
    (left, right) => new Date(left.timestamp) - new Date(right.timestamp),
  );
  let startIndex = -1;

  for (let index = chronologicalLogs.length - 1; index >= 0; index -= 1) {
    if (chronologicalLogs[index].type === "camera_started") {
      startIndex = index;
      break;
    }
  }

  if (startIndex === -1) {
    return null;
  }

  const sessionEntries = chronologicalLogs.slice(startIndex);
  const sessionStartedAt = new Date(sessionEntries[0].timestamp).getTime();
  const stopEntry = sessionEntries.find(
    (entry, index) => index > 0 && entry.type === "camera_stopped",
  );
  const sessionEndedAt = stopEntry
    ? new Date(stopEntry.timestamp).getTime()
    : Date.now();

  let presentMs = 0;
  let absentMs = 0;
  let currentState = null;
  let intervalStartedAt = sessionStartedAt;
  let hasPresenceEntry = false;

  for (const entry of sessionEntries.slice(1)) {
    const entryTime = new Date(entry.timestamp).getTime();

    if (entryTime > sessionEndedAt) {
      break;
    }

    if (entry.type === "present" || entry.type === "absent") {
      hasPresenceEntry = true;

      if (!currentState) {
        addTrackedDuration(entry.type, entryTime - sessionStartedAt);
      } else {
        addTrackedDuration(currentState, entryTime - intervalStartedAt);
      }

      currentState = entry.type;
      intervalStartedAt = entryTime;
      continue;
    }

    if (entry.type === "camera_stopped") {
      if (currentState) {
        addTrackedDuration(currentState, entryTime - intervalStartedAt);
      }
      break;
    }
  }

  if (!hasPresenceEntry && sessionEndedAt > sessionStartedAt) {
    addTrackedDuration("absent", sessionEndedAt - sessionStartedAt);
  } else if (currentState && sessionEndedAt > intervalStartedAt && !stopEntry) {
    addTrackedDuration(currentState, sessionEndedAt - intervalStartedAt);
  }

  const elapsedMs = Math.max(0, sessionEndedAt - sessionStartedAt);
  const trackedTotal = presentMs + absentMs;
  const normalizedTotal = trackedTotal || elapsedMs || 1;

  return {
    startedAt: sessionStartedAt,
    elapsedMs,
    presentMs,
    absentMs,
    presentRatio: (presentMs / normalizedTotal) * 100,
    absentRatio: (absentMs / normalizedTotal) * 100,
  };

  function addTrackedDuration(state, duration) {
    const safeDuration = Math.max(0, duration);

    if (state === "present") {
      presentMs += safeDuration;
      return;
    }

    absentMs += safeDuration;
  }
}

function setCameraUiState(state, overlayMessage) {
  const message = CAMERA_UI_MESSAGES[state] ?? CAMERA_UI_MESSAGES.idle;

  hintText.textContent = message.hint;

  if (overlayMessage ?? message.overlay) {
    overlay.hidden = false;
    overlay.textContent = overlayMessage ?? message.overlay;
    return;
  }

  overlay.hidden = true;
  overlay.textContent = "";
}
