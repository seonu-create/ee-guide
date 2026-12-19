const $ = (id) => document.getElementById(id);

const APP_NAME = "ee-guide-v5";
const ALLOWED_APPS = ["ee-guide-v4", "ee-guide-v5"];
const SCHEMA_VERSION = 1;
const STORAGE_KEY = "ax-vibe-w5:ee-guide:v1";
const MAX_FILE_BYTES = 102400;
const MAX_ITEMS = 200;

const categoryNames = {
  circuit: "회로·소자",
  measurement: "계측·실험",
  semiconductor: "반도체 공정"
};
const allowedCategories = Object.keys(categoryNames);

const defaultGuides = [
  {
    id: "ee-circuit-1",
    title: "[가상] 옴·키르히호프 회로 법칙 입문",
    category: "circuit",
    desc: "직류 회로 해석의 기초 법칙과 회로도 기호 확인용 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  },
  {
    id: "ee-circuit-2",
    title: "[가상] 수동소자 데이터시트 읽기",
    category: "circuit",
    desc: "저항·커패시터 정격, 허용 오차, 회로 안전 기준 확인용 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  },
  {
    id: "ee-measure-1",
    title: "[가상] 오실로스코프·멀티미터 기초 조작",
    category: "measurement",
    desc: "파형 측정 전 프로브 연결과 기본 설정 확인용 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  },
  {
    id: "ee-measure-2",
    title: "[가상] 기초 전자실험실 안전 수칙",
    category: "measurement",
    desc: "전원 공급기 사용 전 단락 방지 및 감전 예방 안전 수칙 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  },
  {
    id: "ee-semi-1",
    title: "[가상] 반도체 8대 단위 공정 흐름",
    category: "semiconductor",
    desc: "산화·포토·식각·증착 등 핵심 공정 순서와 기초 용어 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  },
  {
    id: "ee-semi-2",
    title: "[가상] MOSFET 소자 기본 동작 원리",
    category: "semiconductor",
    desc: "게이트 전압에 따른 채널 형성과 전류 특성 기초 확인용 가상 자료",
    source: "수업용 가상 자료",
    checkedAt: ""
  }
];

let guides = [];
let activeCategory = "all";
let query = "";
let selectedId = null;
let lastListButton = null;
let lastModalTrigger = null;
let addedSeq = 0;
let dataVersion = 0;

let lastSyncedRaw = null;
let corruptedRaw = null;
let importCandidate = null;
let importRequestSeq = 0;
let undoSnapshot = null;

function cloneGuides(arr) {
  return arr.map((g) => ({
    id: g.id,
    title: g.title,
    category: g.category,
    desc: g.desc,
    source: g.source,
    checkedAt: g.checkedAt
  }));
}

function normalize(value) {
  return String(value ?? "").normalize("NFC").trim().toLowerCase();
}

function textOr(value, fallback) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed : fallback;
}

function setStorageStatus(text, level) {
  const el = $("storageStatus");
  el.textContent = text;
  el.className = "storage-status" + (level ? " " + level : "");
}

function buildEnvelope(list) {
  return {
    app: APP_NAME,
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    guides: cloneGuides(list)
  };
}

function validateEnvelopeObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("올바른 JSON 객체 형식이 아닙니다.");
  }
  if (!ALLOWED_APPS.includes(obj.app)) {
    throw new Error(`이 앱(${APP_NAME})과 호환되는 백업 파일이 아닙니다.`);
  }
  if (obj.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`지원하지 않는 형식 버전(${obj.schemaVersion})입니다. 버전 ${SCHEMA_VERSION} 파일을 사용하세요.`);
  }
  if (typeof obj.savedAt !== "string" || Number.isNaN(Date.parse(obj.savedAt))) {
    throw new Error("백업 시각(savedAt) 형식이 올바르지 않습니다.");
  }
  if (!Array.isArray(obj.guides)) {
    throw new Error("guides 항목이 배열이 아닙니다.");
  }
  if (obj.guides.length > MAX_ITEMS) {
    throw new Error(`자료 건수가 최대 허용치(${MAX_ITEMS}건)를 초과했습니다.`);
  }

  const idSet = new Set();
  const dupSet = new Set();
  const cleaned = [];

  obj.guides.forEach((row, idx) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error(`${idx + 1}번째 항목이 올바른 객체가 아닙니다.`);
    }
    const id = typeof row.id === "string" ? row.id.trim() : "";
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const category = typeof row.category === "string" ? row.category.trim() : "";
    const desc = typeof row.desc === "string" ? row.desc.trim() : "";
    const source = typeof row.source === "string" ? row.source.trim() : "";
    const checkedAt = typeof row.checkedAt === "string" ? row.checkedAt.trim() : "";

    if (!id || id.length > 60) throw new Error(`${idx + 1}번째 항목의 ID가 비어 있거나 길이가 잘못되었습니다.`);
    if (idSet.has(id)) throw new Error(`중복된 ID(${id})가 포함되어 있습니다.`);
    idSet.add(id);

    if (!title || title.length > 40) throw new Error(`${idx + 1}번째 항목의 제목은 1~40자여야 합니다.`);
    if (!allowedCategories.includes(category)) throw new Error(`${idx + 1}번째 항목의 분류(${category})가 허용되지 않습니다.`);
    if (desc.length > 120) throw new Error(`${idx + 1}번째 항목의 설명이 120자를 초과했습니다.`);
    if (source.length > 120) throw new Error(`${idx + 1}번째 항목의 출처가 120자를 초과했습니다.`);
    if (checkedAt.length > 40) throw new Error(`${idx + 1}번째 항목의 확인일 길이가 잘못되었습니다.`);

    const dupKey = `${normalize(title)}|${category}`;
    if (dupSet.has(dupKey)) throw new Error(`동일한 분류와 제목(${title})이 중복되어 있습니다.`);
    dupSet.add(dupKey);

    cleaned.push({ id, title, category, desc, source: source || "수업용 가상 자료", checkedAt });
  });

  return { app: obj.app, schemaVersion: obj.schemaVersion, savedAt: obj.savedAt, guides: cleaned };
}

function syncAddedSeq() {
  guides.forEach((g) => {
    const match = /^added-(\d+)$/.exec(g.id);
    if (match) addedSeq = Math.max(addedSeq, Number(match[1]));
  });
}

function loadInitialData() {
  $("storageError").textContent = "";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      guides = cloneGuides(defaultGuides);
      lastSyncedRaw = null;
      setStorageStatus("[미저장] 아직 브라우저에 저장하지 않았습니다. 기본 가상 자료 6건을 표시합니다.", "warn");
      return;
    }
    const parsed = JSON.parse(raw);
    const validated = validateEnvelopeObject(parsed);
    guides = validated.guides;
    syncAddedSeq();
    lastSyncedRaw = raw;
    setStorageStatus(`[저장 완료] 브라우저 저장 자료 ${guides.length}건을 불러왔습니다. (현재 목록과 저장 상태 일치)`, "");
  } catch (err) {
    corruptedRaw = localStorage.getItem(STORAGE_KEY);
    guides = cloneGuides(defaultGuides);
    $("saveBrowserBtn").disabled = true;
    $("downloadCorruptedBtn").classList.remove("hidden");
    setStorageStatus("[확인 필요] 저장 자료를 읽지 못해 덮어쓰기를 중지하고 기본 6건을 임시 표시합니다.", "error");
    $("storageError").textContent = `[불러오기 실패] ${err.message} 원문을 내려받은 뒤 이 저장 키만 삭제하고 백업으로 복구할 수 있습니다.`;
  }
}

function visibleGuides() {
  const normalizedQuery = normalize(query);
  return guides.filter((item) => {
    const categoryMatch = activeCategory === "all" || item.category === activeCategory;
    const textMatch =
      normalizedQuery === "" ||
      normalize(`${item.title} ${item.desc}`).includes(normalizedQuery);
    return categoryMatch && textMatch;
  });
}

function updateDetail(shown) {
  const item = shown.find((g) => g.id === selectedId) || null;
  if (!item) selectedId = null;

  if (item) {
    const cat = categoryNames[item.category] || "기타";
    const desc = textOr(item.desc, "설명 없음");
    const src = textOr(item.source, "출처 확인 필요");
    $("detail").textContent = `${item.title} · ${cat} · ${desc} · ${src}`;
    $("checkedAt").textContent = `정보 확인일: ${textOr(item.checkedAt, "확인 필요")}`;
  } else {
    $("detail").textContent = "자료를 골라 주세요.";
    $("checkedAt").textContent = "정보 확인일: 자료를 골라 주세요.";
  }
}

function render() {
  const shown = visibleGuides();
  updateDetail(shown);

  const catLabel = activeCategory === "all" ? "전체" : (categoryNames[activeCategory] || "기타");
  const queryLabel = normalize(query) ? query.trim() : "(없음)";
  $("statusBar").textContent =
    `전체 ${guides.length}건 · 결과 ${shown.length}건 | 적용한 검색어: ${queryLabel} / 분류: ${catLabel}`;

  document.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.cat === activeCategory));
  });

  const listEl = $("guideList");
  listEl.replaceChildren();

  if (shown.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-msg";
    empty.textContent =
      "현재 검색어와 분류 조건에 맞는 가상 자료가 없습니다. 검색어를 바꾸거나 '조건 초기화' 버튼을 눌러 전체 자료를 확인해 보세요.";
    listEl.appendChild(empty);
    return;
  }

  shown.forEach((item, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.id = item.id;
    btn.setAttribute("aria-pressed", String(item.id === selectedId));
    const cat = categoryNames[item.category] || "기타";
    btn.textContent = `${index + 1}. ${textOr(item.title, "제목 없음")} · ${cat}`;
    btn.addEventListener("click", () => {
      lastListButton = btn;
      selectedId = item.id;
      render();
    });
    listEl.appendChild(btn);
  });
}

function saveBrowser() {
  $("storageError").textContent = "";
  if (corruptedRaw !== null) {
    $("storageError").textContent = "[저장 중지] 읽지 못한 기존 저장 자료가 있어 덮어쓰지 않았습니다.";
    return;
  }
  try {
    if ($("simulateFailCheck").checked) {
      throw new Error("QuotaExceededError: 수업용으로 재현한 저장 용량 오류입니다.");
    }
    const envelope = validateEnvelopeObject(buildEnvelope(guides));
    const raw = JSON.stringify(envelope, null, 2);
    if (new Blob([raw]).size > MAX_FILE_BYTES) {
      throw new Error("저장 크기가 100 KiB 제한을 초과했습니다.");
    }
    const currentStored = localStorage.getItem(STORAGE_KEY);
    if (currentStored !== lastSyncedRaw) {
      throw new Error("다른 탭에서 저장 자료가 변경되어 덮어쓰기를 중지했습니다. 현재 목록을 JSON으로 백업한 뒤 비교하세요.");
    }
    localStorage.setItem(STORAGE_KEY, raw);
    lastSyncedRaw = raw;
    setStorageStatus(`[저장 완료] 현재 목록 ${guides.length}건을 브라우저에 저장했습니다. 새로고침 후 유지 여부를 확인할 수 있습니다.`, "");
  } catch (err) {
    setStorageStatus("[미저장] 브라우저 저장에 실패했습니다. 현재 화면 목록은 그대로 유지했습니다.", "error");
    $("storageError").textContent = `[저장 실패] ${err.message} 'JSON 백업 내려받기'로 현재 목록을 별도 보관할 수 있습니다.`;
  }
}

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function clearPreview() {
  importCandidate = null;
  $("previewBox").classList.add("hidden");
  $("previewSummary").textContent = "";
  $("previewList").replaceChildren();
  $("confirmReplaceCheck").checked = false;
  $("applyBackupBtn").disabled = true;
}

async function inspectBackup(file) {
  const reqId = ++importRequestSeq;
  clearPreview();
  $("importMessage").textContent = "";
  $("importMessage").className = "feedback";

  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    $("importMessage").textContent = "[복구 거절] 파일 크기가 100 KiB를 초과합니다. 현재 목록과 저장 자료는 바꾸지 않았습니다.";
    $("importMessage").className = "feedback error";
    return;
  }

  try {
    const text = await file.text();
    if (reqId !== importRequestSeq) return;
    const parsed = JSON.parse(text);
    const validated = validateEnvelopeObject(parsed);

    importCandidate = {
      envelope: validated,
      snapshotVersion: dataVersion
    };

    $("previewSummary").textContent =
      `적용 전 미리보기: 현재 ${guides.length}건 → 파일 ${validated.guides.length}건으로 전체 교체합니다. (백업 시각: ${validated.savedAt})`;
    const ul = $("previewList");
    ul.replaceChildren();
    if (validated.guides.length === 0) {
      const li = document.createElement("li");
      li.textContent = "빈 목록(0건) 정상 백업 파일입니다.";
      ul.appendChild(li);
    } else {
      validated.guides.slice(0, 6).forEach((item) => {
        const li = document.createElement("li");
        li.textContent = `${item.title} · ${categoryNames[item.category] || "기타"}`;
        ul.appendChild(li);
      });
      if (validated.guides.length > 6) {
        const li = document.createElement("li");
        li.textContent = `외 ${validated.guides.length - 6}건`;
        ul.appendChild(li);
      }
    }
    $("previewBox").classList.remove("hidden");
    $("importMessage").textContent = "[검사 통과] 아직 적용하지 않았습니다. 아래 미리보기를 확인한 뒤 동의하고 적용하거나 취소하세요.";
    $("importMessage").className = "feedback ok";
  } catch (err) {
    if (reqId !== importRequestSeq) return;
    clearPreview();
    $("importMessage").textContent = `[복구 거절] ${err.message} 현재 목록과 브라우저 저장 자료는 바꾸지 않았습니다.`;
    $("importMessage").className = "feedback error";
  }
}

$("saveBrowserBtn").addEventListener("click", saveBrowser);

$("downloadBackupBtn").addEventListener("click", () => {
  const envelope = buildEnvelope(guides);
  downloadTextFile("ee-guide-backup.json", JSON.stringify(envelope, null, 2));
  $("storageError").textContent = "";
});

$("downloadCorruptedBtn").addEventListener("click", () => {
  if (corruptedRaw !== null) {
    downloadTextFile("corrupted-storage-raw.txt", corruptedRaw);
  }
});

const deleteDialog = $("deleteDialog");
$("deleteStorageBtn").addEventListener("click", () => {
  lastModalTrigger = $("deleteStorageBtn");
  deleteDialog.showModal();
});
$("cancelDeleteBtn").addEventListener("click", () => {
  deleteDialog.close("cancel");
});
$("confirmDeleteBtn").addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  lastSyncedRaw = null;
  corruptedRaw = null;
  $("saveBrowserBtn").disabled = false;
  $("downloadCorruptedBtn").classList.add("hidden");
  $("storageError").textContent = "";
  setStorageStatus("[삭제 완료] 이 실습의 브라우저 저장 자료만 삭제했습니다. 현재 화면 목록은 유지됩니다.", "warn");
  deleteDialog.close("confirm");
});
deleteDialog.addEventListener("close", () => {
  if (lastModalTrigger) lastModalTrigger.focus();
});

$("backupFileInput").addEventListener("change", (e) => {
  inspectBackup(e.target.files[0]);
});

$("confirmReplaceCheck").addEventListener("change", (e) => {
  $("applyBackupBtn").disabled = !e.target.checked;
});

$("cancelBackupBtn").addEventListener("click", () => {
  clearPreview();
  $("backupFileInput").value = "";
  $("importMessage").textContent = "[미리보기 취소] 기존 목록과 브라우저 저장 자료를 그대로 유지했습니다.";
  $("importMessage").className = "feedback ok";
});

$("applyBackupBtn").addEventListener("click", () => {
  if (!importCandidate) return;
  if (importCandidate.snapshotVersion !== dataVersion) {
    clearPreview();
    $("importMessage").textContent = "[적용 중단] 미리보기 이후 현재 목록이 변경되어 오래된 미리보기를 취소했습니다. 파일을 다시 선택하세요.";
    $("importMessage").className = "feedback error";
    return;
  }
  undoSnapshot = cloneGuides(guides);
  guides = cloneGuides(importCandidate.envelope.guides);
  syncAddedSeq();
  dataVersion += 1;
  activeCategory = "all";
  query = "";
  $("searchInput").value = "";
  selectedId = null;

  clearPreview();
  $("backupFileInput").value = "";
  $("undoRestoreBtn").disabled = false;
  $("importMessage").textContent = `[복구 적용] 현재 화면 목록을 ${guides.length}건으로 교체했습니다. 새로고침 후 유지하려면 '브라우저 저장'을 실행하세요.`;
  $("importMessage").className = "feedback ok";
  setStorageStatus("[미저장] 복구된 목록이 아직 브라우저에 저장되지 않았습니다.", "warn");
  render();
});

$("undoRestoreBtn").addEventListener("click", () => {
  if (!undoSnapshot) return;
  guides = cloneGuides(undoSnapshot);
  undoSnapshot = null;
  dataVersion += 1;
  $("undoRestoreBtn").disabled = true;
  activeCategory = "all";
  query = "";
  $("searchInput").value = "";
  selectedId = null;
  $("importMessage").textContent = `[되돌리기 완료] 직전 복원 이전 목록(${guides.length}건)으로 되돌렸습니다. 브라우저 저장은 별도입니다.`;
  $("importMessage").className = "feedback ok";
  setStorageStatus("[미저장] 되돌린 목록이 아직 브라우저에 저장되지 않았습니다.", "warn");
  render();
});

$("searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  query = $("searchInput").value.trim();
  render();
});

document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeCategory = btn.dataset.cat;
    render();
  });
});

$("resetFilters").addEventListener("click", () => {
  activeCategory = "all";
  query = "";
  $("searchInput").value = "";
  render();
});

$("closeDetail").addEventListener("click", () => {
  selectedId = null;
  render();
  if (lastListButton && document.body.contains(lastListButton)) {
    lastListButton.focus();
  }
});

function clearFormErrors() {
  ["newTitle", "newCategory", "newDesc"].forEach((id) => $(id).removeAttribute("aria-invalid"));
  $("titleError").textContent = "";
  $("categoryError").textContent = "";
  $("descError").textContent = "";
  $("formFeedback").textContent = "";
  $("formFeedback").className = "feedback";
}

function validateNewGuide(rawTitle, rawCategory, rawDesc) {
  const errors = [];
  const title = rawTitle.trim();
  const desc = rawDesc.trim();

  if (title.length === 0 || title.length > 40) {
    errors.push({ field: "newTitle", target: "titleError", msg: "제목을 1~40자로 입력하세요. 공백만 입력할 수 없습니다." });
  }
  if (!allowedCategories.includes(rawCategory)) {
    errors.push({ field: "newCategory", target: "categoryError", msg: "허용된 분류(회로·소자, 계측·실험, 반도체 공정)를 선택하세요." });
  }
  if (desc.length > 120) {
    errors.push({ field: "newDesc", target: "descError", msg: "설명은 120자 이내로 입력하세요." });
  }
  if (title.length > 0 && allowedCategories.includes(rawCategory)) {
    const isDuplicate = guides.some(
      (g) => normalize(g.title) === normalize(title) && g.category === rawCategory
    );
    if (isDuplicate) {
      errors.push({ field: "newTitle", target: "titleError", msg: "전체 자료에 같은 분류의 동일한 제목이 이미 있습니다." });
    }
  }
  return { errors, title, category: rawCategory, desc };
}

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  clearFormErrors();

  const result = validateNewGuide(
    $("newTitle").value,
    $("newCategory").value,
    $("newDesc").value
  );

  if (result.errors.length > 0) {
    result.errors.forEach((err) => {
      $(err.field).setAttribute("aria-invalid", "true");
      $(err.target).textContent = err.msg;
    });
    $("formFeedback").textContent = `[입력 오류] ${result.errors.length}건을 수정해 주세요. 자료는 추가되지 않았습니다.`;
    $("formFeedback").className = "feedback error";
    $(result.errors[0].field).focus();
    return;
  }

  addedSeq += 1;
  const newItem = {
    id: `added-${addedSeq}`,
    title: result.title,
    category: result.category,
    desc: result.desc,
    source: "수업용 가상 자료(직접 입력)",
    checkedAt: ""
  };
  guides.push(newItem);
  dataVersion += 1;
  undoSnapshot = null;
  $("undoRestoreBtn").disabled = true;

  activeCategory = "all";
  query = "";
  $("searchInput").value = "";
  selectedId = newItem.id;
  $("addForm").reset();

  $("formFeedback").textContent = "[추가 완료] 가상 자료를 추가했습니다. 새로고침 후 유지하려면 '브라우저 저장'을 눌러 주세요.";
  $("formFeedback").className = "feedback ok";
  setStorageStatus("[미저장] 새 자료가 추가되어 아직 브라우저에 저장되지 않았습니다.", "warn");
  render();
});

$("cancelAdd").addEventListener("click", () => {
  $("addForm").reset();
  clearFormErrors();
  $("formFeedback").textContent = "[취소] 입력을 취소했습니다. 기존 자료 목록은 유지됩니다.";
  $("formFeedback").className = "feedback ok";
});

loadInitialData();
render();