const surahs = [
  [87,"الأعلى"],[88,"الغاشية"],[89,"الفجر"],[90,"البلد"],
  [91,"الشمس"],[92,"الليل"],[93,"الضحى"],[94,"الشرح"],
  [95,"التين"],[96,"العلق"],[97,"القدر"],[98,"البينة"],
  [99,"الزلزلة"],[100,"العاديات"],[101,"القارعة"],[102,"التكاثر"],
  [103,"العصر"],[104,"الهمزة"],[105,"الفيل"],[106,"قريش"],
  [107,"الماعون"],[108,"الكوثر"],[109,"الكافرون"],[110,"النصر"],
  [111,"المسد"],[112,"الإخلاص"],[113,"الفلق"],[114,"الناس"]
];

const AUDIO_API = "https://api.mp3quran.net/v4";
const CACHE_NAME = "sudais-surahs-offline-v1";
const RECITER_SEARCH = ["عبد الرحمن السديس", "Abdurrahman As Sudais", "Sudais"];
let sudaisRecitation = null;
let activeButton = null;
let recitationError = null;
let recitationPromise = null;

const list = document.getElementById("surahList");
const player = document.getElementById("audioPlayer");
const statusText = document.getElementById("audioStatus");
const currentTitle = document.getElementById("currentTitle");

function normalizeArabic(value) {
  return (value || "").toLowerCase().normalize("NFD")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

async function apiGet(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("تعذّر الاتصال بمصدر التلاوات.");
  return response.json();
}

async function findSudais() {
  for (const query of RECITER_SEARCH) {
    try {
      const result = await apiGet(`${AUDIO_API}/reciters?q=${encodeURIComponent(query)}&locale=ar&limit=50`);
      const people = Array.isArray(result.data) ? result.data : [];
      const match = people.find(person => {
        const arabic = normalizeArabic(person.name || "");
        const latin = normalizeArabic(person.name_latin || "");
        return arabic.includes("السديس") || latin.includes("sudais");
      });
      if (match) return match;
    } catch (error) { console.warn("Reciter search failed:", error); }
  }
  throw new Error("لم نتمكن من العثور على الشيخ عبد الرحمن السديس في قائمة القراء.");
}

async function loadRecitation() {
  statusText.textContent = "جارٍ تجهيز قائمة التلاوات...";
  recitationError = null;
  try {
    const person = await findSudais();
    const result = await apiGet(`${AUDIO_API}/recitations?reciter=${encodeURIComponent(person.code)}&all=true&locale=ar`);
    const recitations = Array.isArray(result.data) ? result.data : [];
    const hasSurah = item => Array.isArray(item.coverage?.surahs) &&
      item.coverage.surahs.some(number => Number(number) === 87);
    sudaisRecitation =
      recitations.find(item =>
        hasSurah(item) &&
        item.riwayahs?.some(r => r.code === "hafs_an_asim")
      ) ||
      recitations.find(hasSurah) ||
      recitations.find(item => item.riwayahs?.some(r => r.code === "hafs_an_asim")) ||
      recitations[0] ||
      null;
    if (!sudaisRecitation?.code) throw new Error("لم نتمكن من تجهيز تلاوة الشيخ عبد الرحمن السديس من المصدر.");
    statusText.textContent = "اختر سورة. ستُحفَظ على جهازك بعد تنزيلها أول مرة.";
    refreshDownloadBadges();
    return sudaisRecitation;
  } catch (error) {
    recitationError = error;
    statusText.textContent = error.message + " تأكد من اتصال الإنترنت ثم أعد فتح التطبيق.";
    throw error;
  }
}

function cacheKey(number) {
  return new Request(`${location.origin}/__sudais_offline__/${String(number).padStart(3, "0")}.mp3`);
}

async function getAudioUrl(number) {
  if (recitationPromise) await recitationPromise;
  if (recitationError) throw recitationError;
  if (!sudaisRecitation) throw new Error("لم تجهز قائمة تلاوات الشيخ بعد. أعد فتح التطبيق مع اتصال الإنترنت.");
  const path = sudaisRecitation.code.split("/").map(encodeURIComponent).join("/");
  const result = await apiGet(`${AUDIO_API}/recitations/${path}/surahs/${number}`);
  const url = result?.data?.files?.original?.url;
  if (!url) throw new Error("لم يتوفر ملف هذه السورة لدى المصدر.");
  return url;
}

async function playFromCache(number, cache) {
  const response = await cache.match(cacheKey(number));
  if (!response) return false;
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  if (player.dataset.objectUrl) URL.revokeObjectURL(player.dataset.objectUrl);
  player.dataset.objectUrl = objectUrl;
  player.src = objectUrl;
  await player.play();
  return true;
}

async function downloadAndPlay(number, button) {
  const name = surahs.find(item => item[0] === number)[1];
  currentTitle.textContent = `سورة ${name} — الشيخ عبد الرحمن السديس`;
  button.disabled = true;
  button.classList.add("loading");
  statusText.textContent = `جارٍ تنزيل سورة ${name} لحفظها والاستماع إليها دون إنترنت...`;
  try {
    const audioUrl = await getAudioUrl(number);
    const response = await fetch(audioUrl, { mode: "cors" });
    if (!response.ok) throw new Error("تعذّر تنزيل الملف الصوتي من الخادم.");
    const total = Number(response.headers.get("content-length")) || 0;
    let blob;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        statusText.textContent = total
          ? `جارٍ تنزيل سورة ${name}... ${Math.round(received / total * 100)}%`
          : `جارٍ تنزيل سورة ${name}... ${(received / 1048576).toFixed(1)} MB`;
      }
      blob = new Blob(chunks, { type: response.headers.get("content-type") || "audio/mpeg" });
    } else blob = await response.blob();

    if (!blob.size) throw new Error("الملف الصوتي الذي وصل فارغ.");
    const cache = await caches.open(CACHE_NAME);
    await cache.put(cacheKey(number), new Response(blob, {
      headers: { "Content-Type": blob.type || "audio/mpeg", "Content-Length": String(blob.size) }
    }));
    await playFromCache(number, cache);
    statusText.textContent = `تم حفظ سورة ${name}. يمكنك الاستماع إليها الآن ودون إنترنت لاحقًا.`;
    button.classList.add("downloaded");
    button.querySelector(".state").textContent = "محفوظة";
  } catch (error) {
    statusText.textContent = "تعذّر تنزيل السورة: " + error.message;
  } finally {
    button.disabled = false;
    button.classList.remove("loading");
  }
}

async function selectSurah(number, button) {
  const name = surahs.find(item => item[0] === number)[1];
  if (activeButton) activeButton.classList.remove("selected");
  activeButton = button;
  button.classList.add("selected");
  currentTitle.textContent = `سورة ${name} — الشيخ عبد الرحمن السديس`;
  try {
    if (recitationPromise) await recitationPromise;
    if (recitationError) throw recitationError;
    if (!sudaisRecitation) throw new Error("قائمة تلاوات الشيخ لم تجهز. أغلق التطبيق وافتحه مجددًا مع الإنترنت.");
    if (!("caches" in window)) throw new Error("ميزة الحفظ دون إنترنت غير مدعومة في هذا الجهاز.");
    const cache = await caches.open(CACHE_NAME);
    if (await playFromCache(number, cache)) {
      statusText.textContent = `تشغيل سورة ${name} من النسخة المحفوظة دون إنترنت.`;
      return;
    }
    await downloadAndPlay(number, button);
  } catch (error) {
    statusText.textContent = error.message + " إذا لم تكن السورة محفوظة، اتصل بالإنترنت لتنزيلها أولًا.";
  }
}

async function refreshDownloadBadges() {
  if (!("caches" in window)) return;
  const cache = await caches.open(CACHE_NAME);
  for (const button of list.querySelectorAll("[data-surah]")) {
    const saved = await cache.match(cacheKey(Number(button.dataset.surah)));
    if (saved) {
      button.querySelector(".state").textContent = "محفوظة";
      button.classList.add("downloaded");
    }
  }
}

function renderSurahs() {
  surahs.forEach(([number, name]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "surah-row";
    button.dataset.surah = String(number);
    button.innerHTML = `<span class="surah-number">${number}</span><span class="surah-name">${name}</span><span class="state">استماع</span>`;
    button.addEventListener("click", () => selectSurah(number, button));
    list.appendChild(button);
  });
}

renderSurahs();
recitationPromise = loadRecitation();
recitationPromise.catch(() => {});
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(console.warn));
}