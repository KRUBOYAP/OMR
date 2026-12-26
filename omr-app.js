// =========================================================================
// Smart OMR Grader — โค้ดกลางที่ใช้ร่วมกันทุกหน้า (index / setup / students / sheet / results)
// แต่ละหน้าโหลดไฟล์นี้ไฟล์เดียวกัน เบราว์เซอร์จึงจำไว้ใช้ซ้ำ และแต่ละหน้าวาดเฉพาะส่วนของตัวเอง
// =========================================================================
const PAGE = (document.body && document.body.dataset.page) || 'scanner';
const PAGE_URL = { scanner: 'index.html', setup: 'setup.html', students: 'students.html', sheet: 'sheet.html', results: 'results.html' };
// กันพังเมื่อโค้ดกลางอ้างถึงองค์ประกอบของหน้าอื่นที่ไม่ได้โหลดมาในหน้านี้: คืนวัตถุว่างที่ไม่ทำอะไร
const _realGetById = document.getElementById.bind(document);
const _NULL_EL = (() => {
    const noop = function () {};
    const cl = { add() {}, remove() {}, toggle() { return false; }, contains() { return false; }, replace() {} };
    const p = new Proxy(noop, {
        get(t, k) {
            if (k === Symbol.toPrimitive) return () => '';
            if (k === 'then') return undefined;
            if (k === 'value' || k === 'textContent' || k === 'innerHTML' || k === 'innerText' || k === 'id' || k === 'className' || k === 'src' || k === 'href') return '';
            if (k === 'checked' || k === 'disabled' || k === 'hidden') return false;
            if (k === 'length' || k === 'width' || k === 'height' || k === 'selectedIndex' || k === 'scrollTop') return 0;
            if (k === 'classList') return cl;
            if (k === 'dataset' || k === 'style') return {};
            if (k === 'options' || k === 'children' || k === 'files' || k === 'childNodes') return [];
            if (k === 'closest' || k === 'querySelector' || k === 'parentElement' || k === 'parentNode' || k === 'firstChild') return k.startsWith('parent') || k === 'firstChild' ? p : () => null;
            if (k === 'querySelectorAll') return () => [];
            return p;
        },
        set() { return true; }, apply() { return p; }, has() { return true; }
    });
    return p;
})();
document.getElementById = id => _realGetById(id) || _NULL_EL;
const _hasEl = id => !!_realGetById(id);


        // =========================================================================
        // 1. STATE MANAGEMENT & DEFAULT DATA
        // =========================================================================
        const STORAGE_KEY = 'smart_omr_grader_v1';

        let appState = {
            examName: 'สอบกลางภาค 1/2569',
            choiceType: 'ABCD', // 'ABCD' | 'กขคง' | '1234'
            subjects: [
                { id: 'sub_1', name: 'วิทยาศาสตร์', start: 1, end: 10, pointsPerQ: 1.5 },
                { id: 'sub_2', name: 'คณิตศาสตร์', start: 11, end: 20, pointsPerQ: 2 },
                { id: 'sub_3', name: 'ภาษาอังกฤษ', start: 21, end: 30, pointsPerQ: 1 }
            ],
            students: [], // เริ่มว่าง (มีปุ่ม "โหลดรายชื่อตัวอย่าง" ในหน้านักเรียน)
            answerKeys: {}, // { 1: 0, 2: 2, ... } where 0=A, 1=B, 2=C, 3=D
            results: []     // Array of graded student records
        };

        // Editing state for student form
        let editingStudentId = null;

        // Current active scan result before saving
        let currentScanData = null;        let lastScannedImageObj = null;

        // Sheet Layout Constants (Standardized 794 x 1123 px A4)
        const SHEET_W = 794;
        const SHEET_H = 1123;
        const MARKER_SIZE = 28;
        const MARKER_MARGIN = 36; // Center of markers at (50, 50), (744, 50), (50, 1073), (744, 1073)

        // =========================================================================
        // 2. INITIALIZATION & LOCAL STORAGE
        // =========================================================================
        /* =========================================================================
   แพตช์ข้อ 1 และ 2 สำหรับไฟล์ SmartOMR Pro ของคุณ
   ข้อ 1: เปลี่ยนการดัดภาพเป็น perspective (homography) ใช้มุมครบทั้ง 4 จุด
   ข้อ 2: ถ้าหามุมไม่เจอ ให้เตือนและต้องกดบันทึกยืนยันอีกครั้ง
   วิธีใช้ มี 4 ขั้นตอน
   A. ลบฟังก์ชัน warpImageUsingCorners เดิมทั้งฟังก์ชัน แล้ววาง A1-A3 แทน
   B. ในฟังก์ชัน findFourCornerMarkers บรรทัดสุดท้ายก่อน return ให้ใช้โค้ดใน B
   C. ใน processOMRImage แก้ส่วนป้ายสถานะตามโค้ดใน C
   D. แทนที่ saveCurrentScanResult ท่อนต้นตามโค้ดใน D
   ========================================================================= */


/* ---------- A1. แก้สมการ homography 4 จุด (ผ่านการทดสอบแล้ว: 4 มุมแมปตรงทุกจุด) ---------- */
function computeHomography(from, to) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
        const x = from[i].x, y = from[i].y, u = to[i].x, v = to[i].y;
        A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
        A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        if (Math.abs(A[p][c]) < 1e-10) return null;
        [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
        for (let r = c + 1; r < n; r++) {
            const f = A[r][c] / A[c][c];
            for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
            b[r] -= f * b[c];
        }
    }
    const h = new Array(n);
    for (let r = n - 1; r >= 0; r--) {
        let s = b[r];
        for (let k = r + 1; k < n; k++) s -= A[r][k] * h[k];
        h[r] = s / A[r][r];
    }
    return h;
}

/* ---------- A2. ดัดภาพด้วย homography (แทนฟังก์ชันเดิม ชื่อและพารามิเตอร์เหมือนเดิม) ---------- */
function applyH(h, x, y) {
    const w = h[6] * x + h[7] * y + 1;
    return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

// homography จากจุดคู่ตั้งแต่ 4 จุดขึ้นไปด้วยกำลังสองน้อยสุด (normalize พิกัดก่อนเพื่อความเสถียร)
function fitHomography(from, to) {
    const n = from.length;
    if (n < 4) return null;
    if (n === 4) return computeHomography(from, to);
    const norm = pts => {
        let cx = 0, cy = 0; pts.forEach(p => { cx += p.x; cy += p.y; }); cx /= pts.length; cy /= pts.length;
        let d = 0; pts.forEach(p => d += Math.hypot(p.x - cx, p.y - cy)); d /= pts.length;
        return { cx, cy, s: d > 1e-9 ? Math.SQRT2 / d : 1 };
    };
    const nf = norm(from), nt = norm(to);
    const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0)), Atb = new Array(8).fill(0);
    const add = (row, b) => { for (let i = 0; i < 8; i++) { Atb[i] += row[i] * b; for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j]; } };
    for (let i = 0; i < n; i++) {
        const x = (from[i].x - nf.cx) * nf.s, y = (from[i].y - nf.cy) * nf.s;
        const u = (to[i].x - nt.cx) * nt.s, v = (to[i].y - nt.cy) * nt.s;
        add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
        add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
    }
    for (let c = 0; c < 8; c++) {
        let p = c;
        for (let r = c + 1; r < 8; r++) if (Math.abs(AtA[r][c]) > Math.abs(AtA[p][c])) p = r;
        if (Math.abs(AtA[p][c]) < 1e-12) return null;
        [AtA[c], AtA[p]] = [AtA[p], AtA[c]]; [Atb[c], Atb[p]] = [Atb[p], Atb[c]];
        for (let r = c + 1; r < 8; r++) {
            const f = AtA[r][c] / AtA[c][c];
            for (let k = c; k < 8; k++) AtA[r][k] -= f * AtA[c][k];
            Atb[r] -= f * Atb[c];
        }
    }
    const hn = new Array(8);
    for (let r = 7; r >= 0; r--) {
        let s = Atb[r];
        for (let k = r + 1; k < 8; k++) s -= AtA[r][k] * hn[k];
        hn[r] = s / AtA[r][r];
    }
    // H = Tt^-1 * Hn * Tf
    const Hn = [[hn[0], hn[1], hn[2]], [hn[3], hn[4], hn[5]], [hn[6], hn[7], 1]];
    const Tf = [[nf.s, 0, -nf.s * nf.cx], [0, nf.s, -nf.s * nf.cy], [0, 0, 1]];
    const Tti = [[1 / nt.s, 0, nt.cx], [0, 1 / nt.s, nt.cy], [0, 0, 1]];
    const mul = (A, B) => A.map((_, i) => B[0].map((__, j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));
    const H = mul(Tti, mul(Hn, Tf));
    const z = H[2][2];
    if (Math.abs(z) < 1e-12) return null;
    return [H[0][0] / z, H[0][1] / z, H[0][2] / z, H[1][0] / z, H[1][1] / z, H[1][2] / z, H[2][0] / z, H[2][1] / z];
}

// จุดมาร์กทั้งหมดของรูปแบบกระดาษ: 4 มุม + กลางซ้าย/ขวา (ถ้ามี) = จุดหลัก, และจุดย่อย (ถ้ามี)
function allMarkerSpecs(M) {
    const subSize = M.subSize || Math.round(M.size * 0.6);
    const out = [['tl', M.tl], ['tr', M.tr], ['bl', M.bl], ['br', M.br]].map(([k, p]) => ({ key: k, x: p.x, y: p.y, size: M.size, main: true }));
    if (M.ml) out.push({ key: 'ml', x: M.ml.x, y: M.ml.y, size: M.size, main: true });
    if (M.mr) out.push({ key: 'mr', x: M.mr.x, y: M.mr.y, size: M.size, main: true });
    (M.sub || []).forEach((p, i) => out.push({ key: 's' + i, x: p.x, y: p.y, size: subSize, main: false }));
    return out;
}

function warpImageUsingCorners(srcCanvas, dstCanvas, corners) {
    const dstCtx = dstCanvas.getContext('2d');
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const sd = srcCanvas.getContext('2d').getImageData(0, 0, sw, sh).data;

    // จุดมาร์คบนกระดาษมาตรฐาน (ตรงกับ getSheetCoordinates) -> จุดที่เจอในภาพถ่าย
    const _mk = sheetLayout.markers;
    const dstPts = [_mk.tl, _mk.tr, _mk.bl, _mk.br].map(m => ({ x: m.x, y: m.y }));
    const srcPts = [corners.tl, corners.tr, corners.bl, corners.br];
    const h = corners.h || computeHomography(dstPts, srcPts);
    if (!h) {
        dstCtx.drawImage(srcCanvas, 0, 0, SHEET_W, SHEET_H);
        return false;
    }

    const out = dstCtx.createImageData(SHEET_W, SHEET_H);
    const od = out.data;
    for (let y = 0; y < SHEET_H; y++) {
        for (let x = 0; x < SHEET_W; x++) {
            const w = h[6] * x + h[7] * y + 1;
            const sx = (h[0] * x + h[1] * y + h[2]) / w;
            const sy = (h[3] * x + h[4] * y + h[5]) / w;
            const o = (y * SHEET_W + x) * 4;
            if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
                od[o] = od[o + 1] = od[o + 2] = 255; od[o + 3] = 255;
                continue;
            }
            const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
            const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
            for (let c = 0; c < 3; c++) {
                od[o + c] = sd[i00 + c] * (1 - fx) * (1 - fy) + sd[i10 + c] * fx * (1 - fy)
                          + sd[i01 + c] * (1 - fx) * fy + sd[i11 + c] * fx * fy;
            }
            od[o + 3] = 255;
        }
    }
    dstCtx.putImageData(out, 0, 0);
    return true;
}

/* ---------- A3. หาจุดกึ่งกลางมาร์คให้แม่นขึ้น (ตัวหาเดิมได้จุดเอนไปทางมุมบนซ้ายของมาร์ค
   ทำให้ homography เพี้ยน) ---------- */
function refineMarkerCenter(bin, w, h, pt, radius) {
    let cx = pt.x, cy = pt.y;
    const win = Math.round(radius * 1.5);
    for (let iter = 0; iter < 4; iter++) {
        let sx = 0, sy = 0, n = 0;
        for (let y = Math.max(0, Math.round(cy) - win); y <= Math.min(h - 1, Math.round(cy) + win); y++) {
            for (let x = Math.max(0, Math.round(cx) - win); x <= Math.min(w - 1, Math.round(cx) + win); x++) {
                if (bin[y * w + x] === 1) { sx += x; sy += y; n++; }
            }
        }
        if (n === 0) break;
        cx = sx / n; cy = sy / n;
    }
    return { x: cx, y: cy };
}


/* ---------- B. ในฟังก์ชัน findFourCornerMarkers ให้เปลี่ยนบรรทัดสุดท้ายจาก
          return { tl: found[0], tr: found[1], bl: found[2], br: found[3] };
   เป็น ---------- */
// const r = found.map(p => refineMarkerCenter(bin, w, h, p, boxRadius));
// return { tl: r[0], tr: r[1], bl: r[2], br: r[3] };


/* ---------- C. ใน processOMRImage แทนที่ส่วนป้ายสถานะ (บรรทัด statusBadge...) ด้วย ---------- */
// const statusBadge = document.getElementById('scan-status-badge');
// if (detectedCorners) {
//     statusBadge.textContent = 'พบจุดมาร์ค 4 มุม ดัดภาพแบบ perspective แล้ว';
//     statusBadge.className = 'text-xs bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-full font-semibold';
// } else {
//     statusBadge.textContent = 'ไม่พบจุดมาร์คครบ 4 มุม: ผลอาจคลาดเคลื่อน ควรถ่ายใหม่';
//     statusBadge.className = 'text-xs bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full font-semibold';
// }
// window._confirmLowConfidence = false;
//
// และตอนสร้าง currentScanData ให้เพิ่มฟิลด์:  lowConfidence: !(detectedCorners && alignmentOk),


/* ---------- D. ที่ต้นฟังก์ชัน saveCurrentScanResult หลังบรรทัด if (!currentScanData) return; ให้เพิ่ม ---------- */
// if (currentScanData.lowConfidence && !window._confirmLowConfidence) {
//     window._confirmLowConfidence = true;
//     showToast('ภาพนี้จุดมาร์คไม่ครบหรือไม่ตรงตำแหน่ง ตรวจดูผลให้แน่ใจแล้วกดบันทึกอีกครั้งเพื่อยืนยัน', 'warning');
//     return;
// }
// window._confirmLowConfidence = false;


/* =========================================================================
   แพตช์เชื่อม SmartOMR Pro กับ Google Sheets (ผ่าน Apps Script: Code.gs)
   ใส่ 4 ที่ในไฟล์ HTML ของคุณ
   1. HTML การ์ดตั้งค่า: วางต่อท้ายคอลัมน์ซ้ายของแท็บตั้งค่า (ต่อจากการ์ด "รายวิชาในชุดข้อสอบ")
   2. JS ก้อนใหญ่ (ด้านล่างสุดของไฟล์นี้): วางใน <script> ก่อน window.onload
   3. แก้ฟังก์ชันเดิม 5 จุด ตามคำสั่ง HOOK ด้านล่าง
   ========================================================================= */

/* ---------- 1. HTML การ์ดเชื่อมต่อ ----------
<div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
  <h2 class="text-base font-bold text-slate-800">ฐานข้อมูล Google Sheets</h2>
  <div>
    <label class="block text-xs font-medium text-slate-600 mb-1">Web App URL (ลงท้าย /exec)</label>
    <input type="text" id="cloud-url" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono" placeholder="https://script.google.com/macros/s/.../exec">
  </div>
  <div>
    <label class="block text-xs font-medium text-slate-600 mb-1">รหัสลับ (TOKEN ใน Code.gs)</label>
    <input type="password" id="cloud-token" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
  </div>
  <div class="flex gap-2">
    <button onclick="cloudConnect()" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium py-2 rounded-xl">เชื่อมต่อและดึงข้อมูล</button>
    <button onclick="cloudDisconnect()" class="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium px-3 py-2 rounded-xl">ยกเลิก</button>
  </div>
  <p id="cloud-status" class="text-xs text-slate-500">ยังไม่ได้เชื่อมต่อ (ข้อมูลเก็บในเบราว์เซอร์เท่านั้น)</p>
</div>
*/

/* ---------- 3. HOOK: แก้ฟังก์ชันเดิม ----------
 (a) window.onload: หลังบรรทัด lucide.createIcons(); เพิ่ม   cloudInit();
 (b) saveToLocalStorage: ต่อท้ายใน try หลัง localStorage.setItem(...)  เพิ่ม   if (!window._cloudPulling) scheduleCloudSync();
 (c) saveCurrentScanResult: หลังบรรทัด appState.results.unshift(record);  เพิ่ม   cloudCall('addResults', { results: [record] }).catch(cloudError);
 (d) deleteResultRecord: หลังบรรทัด appState.results = ...filter(...)  เพิ่ม   cloudCall('deleteResult', { id: id }).catch(cloudError);
 (e) clearAllResults: หลังบรรทัด appState.results = [];  เพิ่ม   cloudCall('clearResults').catch(cloudError);
*/

/* ---------- 2. JS ก้อนหลัก ---------- */
const CLOUD_KEY = 'smart_omr_cloud_v1';
const CLOUD_DEFAULT = { url: 'https://script.google.com/macros/s/AKfycbyIlfWeTVDYOGPH2_MgDbSqKymzQXYlbIkAZ6yaKJvUCa2524jNy-RPGLaMz62Anvi0/exec', token: '2538' };
let cloud = { url: '', token: '' };
let _syncTimer = null;

function setCloudStatus(text, ok) {
    const el = document.getElementById('cloud-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'text-xs ' + (ok === false ? 'text-rose-600' : ok ? 'text-emerald-600' : 'text-slate-500');
}

function cloudError(err) {
    console.error(err);
    setCloudStatus('ซิงก์ไม่สำเร็จ: ' + (err && err.message ? err.message : err), false);
    const _m = String((err && err.message) || err || '').slice(0, 90);
    showToast('บันทึกลง Google Sheets ไม่สำเร็จ' + (_m ? ' (' + _m + ')' : '') + ' ข้อมูลยังอยู่ในเบราว์เซอร์', 'error');
}

async function cloudCallOnce(action, payload) {
    // ใช้ text/plain เพื่อเลี่ยง CORS preflight ซึ่ง Apps Script ไม่รองรับ
    const res = await fetch(cloud.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: cloud.token }, payload || {}))
    });
    let json;
    try { json = await res.json(); }
    catch (e) { throw new Error('Apps Script ตอบกลับไม่ใช่ JSON (HTTP ' + res.status + ') ตรวจ URL /exec และการ Deploy'); }
    if (!json.ok) throw new Error(json.error || 'เกิดข้อผิดพลาด');
    return json;
}
// ส่งทีละคำขอ (กันชนกันที่ LockService ของ Apps Script) และลองใหม่เมื่อเน็ตหลุด/ล็อกไม่ว่าง
// ทุก action ทำซ้ำได้ปลอดภัย (addResults ตัด id ซ้ำ, deleteResult/saveConfig ทำซ้ำได้)
let _cloudQueue = Promise.resolve();
function cloudCall(action, payload) {
    if (!cloud.url) return Promise.resolve(null);
    const run = async () => {
        let last;
        for (let i = 0; i < 3; i++) {
            try { return await cloudCallOnce(action, payload); }
            catch (e) {
                last = e;
                const m = String((e && e.message) || e);
                if (!/lock|Failed to fetch|NetworkError|Load failed|too many|timed out|Service|HTTP 5/i.test(m)) break;
                await new Promise(r => setTimeout(r, 1500 * (i + 1)));
            }
        }
        throw last;
    };
    const p = _cloudQueue.then(run, run);
    _cloudQueue = p.catch(() => {});
    return p;
}

function cloudConfigPayload() {
    const obj = {
        examName: appState.examName,
        choiceType: appState.choiceType,
        subjects: appState.subjects,
        answerKeys: appState.answerKeys,
        layout: sheetLayout,
        sets: appState.sets,
        resultSet: appState.resultSet,
        deletedSets: appState.deletedSets || [],
        logs: (appState.logs || []).slice(),
        sheetStyle: appState.sheetStyle || null
    };
    // เซลล์ใน Google Sheets เก็บได้ไม่เกิน 50,000 ตัวอักษร: ตัด log เก่าที่ฝั่งชีตถ้าใหญ่เกิน (ในเครื่องยังเก็บครบ)
    let n = JSON.stringify(obj).length;
    while (n > 300000 && obj.logs.length > 0) {
        obj.logs = obj.logs.slice(Math.max(1, Math.ceil(obj.logs.length * 0.2)));
        n = JSON.stringify(obj).length;
    }
    if (n > 900000) throw new Error('ข้อมูลชุดข้อสอบ/เฉลยใหญ่เกินไปสำหรับซิงก์ ลองลบชุดข้อสอบที่ไม่ใช้แล้ว');
    return obj;
}

// รวมชุดข้อสอบของชีตกับของเครื่องนี้: ชุดที่แก้ล่าสุดชนะ ชุดที่ลบแล้วไม่กลับมา
function mergeCloudSets(cfg) {
    if (cfg) mergeLogs(cfg.logs);
    if (cfg && cfg.sheetStyle && !appState.sheetStyle) appState.sheetStyle = cfg.sheetStyle;
    if (!cfg || !Array.isArray(cfg.sets) || !cfg.sets.length) return false;
    const gone = new Set([...(appState.deletedSets || []), ...(cfg.deletedSets || [])]);
    const byId = new Map(cfg.sets.map(x => [x.id, x]));
    (appState.sets || []).forEach(x => {
        const r = byId.get(x.id);
        if (r ? (x.updated || 0) > (r.updated || 0) : x.updated) byId.set(x.id, x);
    });
    appState.deletedSets = [...gone];
    appState.sets = [...byId.values()].filter(x => !gone.has(x.id));
    appState.resultSet = Object.assign({}, cfg.resultSet, appState.resultSet);
    const set = appState.sets.find(x => x.id === appState.activeSetId) || appState.sets[0];
    if (set) {
        const d = JSON.parse(JSON.stringify(set));
        appState.activeSetId = d.id;
        appState.examName = d.examName; appState.choiceType = d.choiceType;
        appState.subjects = d.subjects; appState.answerKeys = d.answerKeys;
        sheetLayout = d.layout;
        try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {}
    }
    return true;
}

// ---------- ผู้ตรวจ + ประวัติการใช้งาน (audit log) ----------
const INSPECTOR_KEY = 'smart_omr_inspector';
const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function getInspector() { try { return (localStorage.getItem(INSPECTOR_KEY) || '').trim(); } catch (e) { return ''; } }
function setInspector(v) { try { localStorage.setItem(INSPECTOR_KEY, String(v).trim()); } catch (e) {} }
function logEvent(action, detail) {
    if (!Array.isArray(appState.logs)) appState.logs = [];
    appState.logs.push({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        t: Date.now(), who: getInspector() || '(ไม่ระบุชื่อ)',
        action: action, detail: detail || '', exam: appState.examName || '', setId: appState.activeSetId || ''
    });
    if (appState.logs.length > 500) appState.logs = appState.logs.slice(-500);
}
function mergeLogs(remoteLogs) {
    if (!Array.isArray(remoteLogs)) return;
    const m = new Map();
    remoteLogs.concat(appState.logs || []).forEach(l => { if (l && l.id) m.set(l.id, l); });
    appState.logs = [...m.values()].sort((a, b) => a.t - b.t).slice(-500);
}
// log ของชุดข้อสอบที่เลือก (log เก่าที่ไม่มี setId ใช้ชื่อข้อสอบเทียบ) และตัวกรองผู้ตรวจ
function auditLogsForView() {
    const who = document.getElementById('filter-results-inspector')?.value || '';
    return (appState.logs || []).filter(l =>
        (l.setId ? l.setId === appState.activeSetId : l.exam === appState.examName) &&
        (!who || (who === '__none__' ? (l.who === '(ไม่ระบุชื่อ)') : l.who === who)));
}
// ---------- เช็คขาดสอบจากรายชื่อนักเรียน (ชุดข้อสอบที่เลือก) ----------
// เข้าสอบ = มีผลตรวจที่ไม่ใช่ขาดสอบ/ยกเลิก, ขาดสอบ = มีป้ายขาดสอบ (กรรมการฝนวง หรือกดบันทึกเอง), ยังไม่ได้ตรวจ = ไม่มีผลเลยในชุดนี้
function attendanceStatus() {
    const roomFilter = document.getElementById('filter-results-room')?.value || '';
    const hideOther = false;  // นับตามรายชื่อในชุด แม้สอบชุดอื่นแล้ว
    const byId = new Map();
    setResults().forEach(r => {
        const k = normalizeStudentId(r.studentId);
        const e = byId.get(k) || { att: false, absId: null };
        if (r.absent) e.absId = r.id; else if (!r.cancelled) e.att = true;
        byId.set(k, e);
    });
    const other = studentCheckStatus().other;
    const roster = sheetStudents().filter(s => !roomFilter || (s.room || '-') === roomFilter);
    const out = { total: roster.length, att: 0, abs: 0, pending: 0, elsewhere: 0, rows: [] };
    roster.forEach(s => {
        const k = normalizeStudentId(s.id), e = byId.get(k);
        if (e && e.att) { out.att++; return; }
        if (e && e.absId) { out.abs++; out.rows.push({ s, status: 'absent', recId: e.absId }); return; }
        if (hideOther && other.has(k)) { out.elsewhere++; return; }
        out.pending++; out.rows.push({ s, status: 'pending' });
    });
    return out;
}
function updateAttendanceBadge() {
    const b = document.getElementById('attendance-badge');
    if (!b) return;
    const st = attendanceStatus(), n = st.abs + st.pending;
    b.textContent = n; b.classList.toggle('hidden', !n);
    // ปุ่มเช็คขาดสอบแสดงเมื่อมีคนขาดสอบหรือยังไม่ได้ตรวจ (ซ่อนเมื่อครบทุกคน เว้นแต่เปิดแผงอยู่)
    const btn = document.getElementById('attendance-btn'), box = document.getElementById('attendance-box');
    if (btn) btn.classList.toggle('hidden', !n && !(box && !box.classList.contains('hidden')));
}
function renderAttendance() {
    const body = document.getElementById('att-body');
    if (!body) return;
    const st = attendanceStatus();
    const chip = (t, c) => `<span class="px-2 py-0.5 rounded-full font-semibold ${c}">${t}</span>`;
    document.getElementById('att-chips').innerHTML =
        chip(`ทั้งหมด ${st.total}`, 'bg-slate-100 text-slate-700') + chip(`เข้าสอบ ${st.att}`, 'bg-emerald-100 text-emerald-800') +
        chip(`ขาดสอบ ${st.abs}`, 'bg-slate-800 text-white') + chip(`ยังไม่ได้ตรวจ ${st.pending}`, 'bg-amber-100 text-amber-900') +
        (st.elsewhere ? chip(`ตรวจชุดอื่นแล้ว ${st.elsewhere}`, 'bg-indigo-50 text-indigo-700') : '');
    const LIMIT = 300;
    body.innerHTML = st.rows.slice(0, LIMIT).map(x => `<tr>
        <td class="py-1.5 px-3 font-mono font-semibold text-slate-800">${escHtml(x.s.id)}</td>
        <td class="py-1.5 px-3 text-slate-700">${escHtml(x.s.name)}</td>
        <td class="py-1.5 px-3 text-slate-500">${escHtml(x.s.room || '-')}</td>
        <td class="py-1.5 px-3">${x.status === 'absent' ? '<span class="font-bold bg-slate-800 text-white rounded px-1.5 py-0.5">ขาดสอบ</span>' : '<span class="font-semibold text-amber-700">ยังไม่ได้ตรวจ</span>'}</td>
        <td class="py-1.5 px-3 text-right">${x.status === 'absent'
            ? `<button data-id="${escHtml(x.recId)}" onclick="deleteResultRecord(this.dataset.id)" class="text-slate-500 hover:text-rose-600 font-medium">ยกเลิกขาดสอบ</button>`
            : `<button data-id="${escHtml(x.s.id)}" onclick="markAbsentById(this.dataset.id)" class="text-amber-700 hover:text-amber-900 font-medium">บันทึกขาดสอบ</button>`}</td></tr>`).join('')
        || '<tr><td colspan="5" class="py-6 text-center text-slate-400">ไม่มีรายชื่อที่ขาดสอบหรือค้างตรวจ</td></tr>';
    document.getElementById('att-note').textContent = st.rows.length > LIMIT ? `แสดง ${LIMIT} จาก ${st.rows.length} รายการ (ใช้ตัวกรองห้องเพื่อดูส่วนที่เหลือ หรือส่งออก CSV)` : '';
    updateAttendanceBadge();
}
function toggleAttendance() {
    const box = document.getElementById('attendance-box');
    box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) renderAttendance();
}
function makeAbsentRecord(stu) {
    const subs = appState.subjects.map(sub => {
        const n = Math.max(0, sub.end - sub.start + 1);
        return { id: sub.id, name: sub.name, correct: 0, totalQ: n, score: 0, maxScore: Number((n * sub.pointsPerQ).toFixed(2)) };
    });
    return {
        id: 'res_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        studentId: stu.id, studentName: stu.name, studentRoom: stu.room || '-',
        totalScore: 0, maxScore: getTotalMaxScore(), correctCount: 0, wrongCount: 0, invalidCount: getTotalQuestions(),
        subjectScores: subs, timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
        lowConfidence: false, absent: true, cancelled: false, manualAbsent: true,
        inspector: getInspector(), savedAt: Date.now(), setId: appState.activeSetId
    };
}
function commitAbsentRecords(stus, opts) {
    opts = opts || {};
    const asked = stus.length;
    stus = stus.filter(x => canTakeExam(x.id));
    if (asked && !stus.length) showToast('ไม่ได้อยู่ในชุดข้อสอบนี้ บันทึกขาดสอบไม่ได้', 'error');
    if (!stus.length) return;
    if (!getInspector()) {
        showToast('กรุณากรอกชื่อผู้ตรวจที่แท็บสแกนก่อน (ใช้บันทึกว่าใครเป็นคนกดขาดสอบ)', 'warning');
        return;
    }
    const recs = stus.map(s => { const r = makeAbsentRecord(s); if (opts.fromScan) { r.manualAbsent = false; r.lowConfidence = !!(currentScanData && currentScanData.lowConfidence); } return r; });
    recs.forEach((rec, i) => { rec.id += '_' + i; appState.results.unshift(rec); appState.resultSet[rec.id] = appState.activeSetId; markPending(rec.id); });
    logEvent('บันทึกขาดสอบ', stus.length === 1 ? `${stus[0].id} ${stus[0].name}` : `${stus.length} คน (กดบันทึกจากรายชื่อ)`);
    cloudCall('addResults', { results: recs }).then(r => { if (r) unmarkPending(recs.map(x => x.id)); }).catch(cloudError);
    saveToLocalStorage(false);
    updateHeaderSummaries(); populateResultsRoomFilter(); renderResultsTable(); populateScanQuickPick();
    showToast(`บันทึกขาดสอบ ${stus.length} คนแล้ว`, 'success');
    if (opts.fromScan) {
        currentScanData = null;
        showAbsentBar(false);
        document.getElementById('btn-save-scan').disabled = true;
        const nb = document.getElementById('next-scan-bar');
        if (nb) { nb.classList.remove('hidden'); lucide.createIcons(); setTimeout(() => nb.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100); }
    }
}
function showAbsentBar(on) {
    const b = document.getElementById('scan-absent-bar');
    if (!b) return;
    b.classList.toggle('hidden', !on);
    if (on) lucide.createIcons();
}
function saveAsAbsent() {
    if (!currentScanData) return;
    const id = document.getElementById('scanned-student-id').value.trim() || 'ไม่ระบุ';
    const stu = findStudentById(id) || { id, name: 'ไม่ระบุชื่อในระบบ', room: '-' };
    commitAbsentRecords([stu], { fromScan: true });
}
function dismissAbsent() {
    if (!currentScanData) return;
    currentScanData.absent = false;
    showAbsentBar(false);
    showToast('ยกเลิกป้ายขาดสอบของกระดาษนี้แล้ว จะตรวจตามปกติ', 'info');
}
function markAbsentById(id) {
    const s = findStudentById(id);
    if (s) commitAbsentRecords([s]);
}
function markAllPendingAbsent() {
    const list = attendanceStatus().rows.filter(x => x.status === 'pending').map(x => x.s);
    if (!list.length) { showToast('ไม่มีรายชื่อที่ยังไม่ได้ตรวจ', 'info'); return; }
    if (!confirm(`บันทึกขาดสอบ ${list.length} คน (ที่ยังไม่มีผลตรวจในชุดข้อสอบ "${appState.examName}") ใช่หรือไม่?`)) return;
    commitAbsentRecords(list);
}
function exportAttendanceCSV() {
    const st = attendanceStatus();
    const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const rows = ['รหัสนักเรียน,ชื่อ-นามสกุล,ห้อง,สถานะ,ชุดข้อสอบ'];
    st.rows.forEach(x => rows.push([q(x.s.id), q(x.s.name), q(x.s.room || '-'), q(x.status === 'absent' ? 'ขาดสอบ' : 'ยังไม่ได้ตรวจ'), q(appState.examName)].join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' }));
    a.download = 'omr-absent.csv'; a.click();
}

function renderAuditLog() {
    const body = document.getElementById('audit-log-body');
    if (!body) return;
    const logs = auditLogsForView().reverse();
    document.getElementById('audit-log-count').textContent = logs.length;
    body.innerHTML = logs.map(l => `<tr>
        <td class="py-1.5 px-3 whitespace-nowrap text-slate-500">${escHtml(new Date(l.t).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'medium' }))}</td>
        <td class="py-1.5 px-3 font-medium text-slate-800">${escHtml(l.who)}</td>
        <td class="py-1.5 px-3 text-slate-700">${escHtml(l.action)}</td>
        <td class="py-1.5 px-3 text-slate-500">${escHtml(l.detail)}</td></tr>`).join('') ||
        '<tr><td colspan="4" class="py-6 text-center text-slate-400">ยังไม่มีประวัติ</td></tr>';
}
function toggleAuditLog() {
    const box = document.getElementById('audit-log-box');
    box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) renderAuditLog();
}
function exportAuditCSV() {
    const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const rows = ['เวลา,ผู้ตรวจ,การกระทำ,รายละเอียด,ชุดข้อสอบ'];
    auditLogsForView().forEach(l => rows.push([q(new Date(l.t).toLocaleString('th-TH')), q(l.who), q(l.action), q(l.detail), q(l.exam)].join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' }));
    a.download = 'omr-log.csv'; a.click();
}
document.addEventListener('DOMContentLoaded', () => { const el = document.getElementById('inspector-name'); if (el) el.value = getInspector(); try { loadSheetArt(); } catch (e) {} });

// รหัสตรวจเฉลย 4 ตัว คำนวณจากเฉลยทุกข้อของชุดที่เปิดอยู่ ใช้เทียบข้ามเครื่องได้
function keyFingerprint() {
    let total = 0;
    try { total = getTotalQuestions(); } catch (e) {}
    const s = [];
    for (let i = 1; i <= total; i++) s.push(appState.answerKeys[i] ?? 0);
    let x = 5381;
    const str = s.join('');
    for (let i = 0; i < str.length; i++) x = ((x * 33) ^ str.charCodeAt(i)) >>> 0;
    return x.toString(16).toUpperCase().padStart(8, '0').slice(0, 4) + '-' + total;
}
function updateKeyFingerprint() {
    const el = document.getElementById('key-fingerprint');
    if (el) el.textContent = 'รหัส ' + keyFingerprint();
}

// ดึงเฉลย/ชุดข้อสอบล่าสุดจากชีต (ไม่แตะนักเรียนและผลตรวจ) กันเครื่องที่เปิดค้างใช้เฉลยเก่า
let _refreshing = false, _lastRefreshAt = 0;
async function cloudRefreshKeys() {
    if (!cloud.url || _refreshing || _syncPending || window._cloudPulling) return;
    // ไม่ดึงข้อมูลขณะมีผลสแกนที่ยังไม่บันทึก (กันหน้าจอเปลี่ยนใต้มือ) และไม่ถี่เกิน 30 วินาที (ลดภาระมือถือตอนกลับจากแอปกล้อง)
    if (typeof currentScanData !== 'undefined' && currentScanData) return;
    if (Date.now() - _lastRefreshAt < 30000) return;
    _lastRefreshAt = Date.now();
    _refreshing = true;
    try {
        const before = JSON.stringify([appState.sets, appState.activeSetId, appState.answerKeys]);
        const remote = await cloudCall('load');
        if (_syncPending) return; // ระหว่างรอ มีการแก้ในเครื่อง ให้รอบซิงก์จัดการเอง
        window._cloudPulling = true;
        try { mergeCloudSets(remote.config); ensureAnswerKeysPopulated(); saveToLocalStorage(false); }
        finally { window._cloudPulling = false; }
        if (before !== JSON.stringify([appState.sets, appState.activeSetId, appState.answerKeys])) {
            renderAll(); renderLayoutInfo();
            showToast('อัปเดตเฉลยจากเครื่องอื่นแล้ว', 'info');
        }
        updateKeyFingerprint();
    } catch (e) { console.warn('refresh keys', e); }
    finally { _refreshing = false; }
}
let _syncPending = false;
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cloudRefreshKeys(); });
window.addEventListener('focus', () => cloudRefreshKeys());
setInterval(() => { if (document.visibilityState === 'visible') cloudRefreshKeys(); }, 60000);

// รวมรายชื่อนักเรียนจากชีตกับในเครื่อง ไม่ทับกัน: ชีตเป็นหลัก + เก็บของในเครื่องที่ยังไม่ขึ้นชีต (dirty)
// รหัสที่ลบในเครื่องนี้ (deletedStudentIds) จะไม่ถูกดึงกลับมาจนกว่าจะซิงก์ขึ้นชีตสำเร็จ
function mergeStudents(remote) {
    const dirty = !!appState.studentsDirty;
    const tomb = new Set(appState.deletedStudentIds || []);
    const local = new Map((appState.students || []).map(s => [s.id, s]));
    const out = [];
    (remote || []).forEach(r => {
        const l = local.get(r.id);
        if (!l && tomb.has(r.id)) return;
        const no = (r.no !== undefined && r.no !== '') ? String(r.no) : ((l && l.no) || '');
        out.push(l && dirty ? Object.assign({}, r, l, { no: l.no || no }) : Object.assign({}, r, { no }));
        local.delete(r.id);
    });
    if (dirty) local.forEach(l => out.push(l));
    out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    appState.students = out;
}
// ผลตรวจที่ยังไม่ขึ้น Google Sheets สำเร็จ: ต้องไม่ถูกทับตอนดึงข้อมูลจากชีต
function pendingIds() { if (!Array.isArray(appState.pendingResultIds)) appState.pendingResultIds = []; return appState.pendingResultIds; }
function markPending(id) { const p = pendingIds(); if (!p.includes(id)) p.push(id); }
function persistQuiet() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appState)); } catch (e) {} }
function unmarkPending(ids) { appState.pendingResultIds = pendingIds().filter(x => !ids.includes(x)); persistQuiet(); }
// ผลตรวจที่ลบในเครื่องแล้วแต่ยังลบบนชีตไม่สำเร็จ: ต้องไม่ถูกดึงกลับมา และจะลองลบซ้ำ
function pendingDeletes() { if (!Array.isArray(appState.pendingDeleteIds)) appState.pendingDeleteIds = []; return appState.pendingDeleteIds; }
function markDeleted(ids) { const p = pendingDeletes(); ids.forEach(id => { if (!p.includes(id)) p.push(id); }); }
function unmarkDeleted(ids) { appState.pendingDeleteIds = pendingDeletes().filter(x => !ids.includes(x)); persistQuiet(); }
async function cloudDeleteResults(ids) {
    if (!ids.length) return null;
    let r;
    try { r = await cloudCall('deleteResults', { ids: ids }); }
    catch (e) {
        // Code.gs เวอร์ชันเก่ายังไม่มี deleteResults: ลบทีละรายการแทน
        if (/ไม่รู้จัก action/.test(String((e && e.message) || e))) { for (const id of ids) r = await cloudCall('deleteResult', { id: id }); }
        else throw e;
    }
    if (r) unmarkDeleted(ids);
    return r;
}
let _lastSynced = { config: '', students: '' }, _cloudChecked = false;
function scheduleCloudSync() {
    if (JSON.stringify(appState.students) !== _lastSynced.students && !appState.studentsDirty) { appState.studentsDirty = true; persistQuiet(); }
    if (!cloud.url) return;
    clearTimeout(_syncTimer);
    _syncPending = true;
    setCloudStatus('รอบันทึกลง Google Sheets...');
    _syncTimer = setTimeout(async () => {
        try {
            const before = JSON.stringify([appState.sets, appState.activeSetId]);
            const remote = await cloudCall('load');
            mergeCloudSets(remote.config);
            const _nBefore = (appState.students || []).length;
            const _wasDirty = !!appState.studentsDirty;
            mergeStudents(remote.students);
            if (!_wasDirty) _lastSynced.students = JSON.stringify(appState.students);
            if (before !== JSON.stringify([appState.sets, appState.activeSetId]) || _nBefore !== appState.students.length) { renderAll(); renderLayoutInfo(); }
            const cfgJson = JSON.stringify(cloudConfigPayload());
            const stuJson = JSON.stringify(appState.students);
            if (cfgJson !== _lastSynced.config) {
                await cloudCall('saveConfig', { config: JSON.parse(cfgJson) });
                _lastSynced.config = cfgJson;
            }
            if (stuJson !== _lastSynced.students) {
                await cloudCall('saveStudents', { students: appState.students });
                _lastSynced.students = stuJson;
                appState.studentsDirty = false; appState.deletedStudentIds = []; persistQuiet();
            } else if (appState.studentsDirty) {
                appState.studentsDirty = false; appState.deletedStudentIds = []; persistQuiet();
            }
            if (!_cloudChecked) {
                const check = await cloudCall('load');
                if (!check.config || !Array.isArray(check.config.sets)) {
                    setCloudStatus('Code.gs ไม่ได้เก็บรายการชุดข้อสอบ เครื่องอื่นจะเห็นแค่ชุดเดียว ต้องแก้ Code.gs', false);
                    showToast('ชุดข้อสอบหลายชุดยังไม่ถูกเก็บลง Google Sheets', 'error');
                    return;
                }
                _cloudChecked = true;
            }
            setCloudStatus('ซิงก์ล่าสุด ' + new Date().toLocaleTimeString('th-TH'), true);
        } catch (e) { cloudError(e); }
        finally { _syncPending = false; updateKeyFingerprint(); }
    }, 1200);
}

async function cloudPull() {
    setCloudStatus('กำลังดึงข้อมูลจาก Google Sheets...');
    const d = await cloudCall('load');
    const hasConfig = d.config && Array.isArray(d.config.subjects) && d.config.subjects.length > 0;
    if (!hasConfig) {
        // ชีตยังว่าง: อัปโหลดข้อมูลในเบราว์เซอร์ขึ้นไปเป็นข้อมูลตั้งต้น
        await cloudCall('saveConfig', { config: cloudConfigPayload() });
        await cloudCall('saveStudents', { students: appState.students });
        await cloudCall('addResults', { results: appState.results });
        unmarkPending(appState.results.map(r => r.id));
        setCloudStatus('ชีตว่าง จึงอัปโหลดข้อมูลปัจจุบันขึ้นไปแล้ว', true);
        return;
    }
    window._cloudPulling = true;
    let keepLocal, keepStudents, localOnly, delIds = [];
    try {
    const merged = mergeCloudSets(d.config);
    keepLocal = !merged && (appState.sets || []).length > 1; // ชีตยังเป็นแบบชุดเดียว: ไม่ทับชุดในเครื่อง
    if (!merged && !keepLocal) {
        appState.examName = d.config.examName || appState.examName;
        appState.choiceType = d.config.choiceType || appState.choiceType;
        appState.subjects = d.config.subjects;
        appState.answerKeys = d.config.answerKeys || {};
        if (d.config.layout) { const lv = validateLayout(d.config.layout); if (lv.ok) { sheetLayout = lv.layout; try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {} } }
    }
    const _oldNo = {};
    appState.students.forEach(st => { if (st.no) _oldNo[st.id] = st.no; });
    // รายชื่อที่แก้ในเครื่องแต่ยังไม่ขึ้นชีต (ซิงก์ครั้งก่อนล้มเหลว) ต้องไม่ถูกทับ
    keepStudents = !!appState.studentsDirty && (appState.students || []).length > 0;
    mergeStudents(d.students);
    if (!appState.studentsDirty) _lastSynced.students = JSON.stringify(appState.students);
    // ผลตรวจ: ใช้ของชีตเป็นหลัก + เก็บผลที่บันทึกในเครื่องแล้วยังไม่ขึ้นชีตไว้ แล้วอัปโหลดตามขึ้นไป
    delIds = pendingDeletes().slice();
    const delSet = new Set(delIds);
    const serverRes = d.results.filter(r => !delSet.has(r.id)); // ลบในเครื่องแล้ว ห้ามดึงกลับ
    const serverIds = new Set(serverRes.map(r => r.id));
    const pend = new Set(pendingIds());
    localOnly = (appState.results || []).filter(r => pend.has(r.id) && !serverIds.has(r.id) && !delSet.has(r.id));
    appState.pendingResultIds = pendingIds().filter(id => !serverIds.has(id) && !delSet.has(id));
    appState.results = localOnly.concat(serverRes.slice().reverse()); // ในชีตเรียงเก่า->ใหม่ แอปแสดงใหม่->เก่า
    ensureAnswerKeysPopulated();
    saveToLocalStorage(false);
    } finally { window._cloudPulling = false; }
    if (delIds.length) cloudDeleteResults(delIds).catch(cloudError);
    renderAll();
    renderLayoutInfo();
    if (keepLocal || keepStudents) scheduleCloudSync(); // อัปโหลดทุกชุด/รายชื่อของเครื่องนี้ขึ้นชีต
    if (localOnly.length) {
        cloudCall('addResults', { results: localOnly.slice().reverse() })
            .then(r => { if (r) { unmarkPending(localOnly.map(x => x.id)); setCloudStatus('อัปโหลดผลตรวจที่ค้างในเครื่อง ' + localOnly.length + ' รายการขึ้นชีตแล้ว', true); } })
            .catch(cloudError);
    }
    setCloudStatus('ดึงข้อมูลแล้ว: นักเรียน ' + d.students.length + ' คน, ผลตรวจ ' + d.results.length + ' รายการ', true);
}

async function cloudConnect() {
    cloud.url = document.getElementById('cloud-url').value.trim();
    if (cloud.url && !/^https?:\/\//.test(cloud.url)) cloud.url = 'https://' + cloud.url;
    cloud.token = document.getElementById('cloud-token').value;
    if ((appState.students || []).length) { appState.studentsDirty = true; persistQuiet(); }
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(cloud.url)) {
        setCloudStatus('URL ต้องขึ้นต้นด้วย https://script.google.com และลงท้าย /exec', false);
        return;
    }
    try {
        await cloudPull();
        localStorage.setItem(CLOUD_KEY, JSON.stringify(cloud));
    } catch (e) { cloudError(e); }
}

function cloudDisconnect() {
    cloud = { url: '', token: '' };
    try { localStorage.removeItem(CLOUD_KEY); } catch (e) {}
    document.getElementById('cloud-url').value = '';
    document.getElementById('cloud-token').value = '';
    setCloudStatus('ยังไม่ได้เชื่อมต่อ (ข้อมูลเก็บในเบราว์เซอร์เท่านั้น)');
}

async function cloudInit() {
    try {
        const saved = JSON.parse(localStorage.getItem(CLOUD_KEY) || 'null') || CLOUD_DEFAULT;
        if (!saved || !saved.url) return;
        cloud = saved;
        document.getElementById('cloud-url').value = cloud.url;
        document.getElementById('cloud-token').value = cloud.token;
        let pulled = false;
        try { pulled = sessionStorage.getItem('omr_cloud_pulled') === '1'; } catch (e) {}
        if (pulled) { setCloudStatus('เชื่อมต่อแล้ว (ดึงข้อมูลล่าสุดแล้วในรอบนี้ · กดปุ่มเชื่อมต่อเพื่อดึงใหม่)', true); return; }
        await cloudPull();
        try { sessionStorage.setItem('omr_cloud_pulled', '1'); } catch (e) {}
    } catch (e) { cloudError(e); }
}



// =========================================================================
// เลขที่ + อัปโหลดไฟล์รายชื่อ + พิมพ์เป็นชุด + ส่งออก Google Sheets สาธารณะ
// =========================================================================
function _digits(v) {
    return String(v == null ? '' : v).replace(/[๐-๙]/g, c => String(c.charCodeAt(0) - 0x0E50));
}

function compareStudents(a, b) {
    const r = String(a.room || '').localeCompare(String(b.room || ''), 'th', { numeric: true });
    if (r) return r;
    const na = a.no ? parseInt(a.no, 10) : 1e9, nb = b.no ? parseInt(b.no, 10) : 1e9;
    if (na !== nb) return na - nb;
    return String(a.id).localeCompare(String(b.id));
}

function parseDelimited(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const cnt = ch => (first.match(new RegExp(ch === '\t' ? '\\t' : '\\' + ch, 'g')) || []).length;
    const delim = [['\t', cnt('\t')], [',', cnt(',')], [';', cnt(';')]].sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
            if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
            else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === delim) { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cur); cur = ''; rows.push(row); row = [];
        } else cur += ch;
    }
    row.push(cur);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
}

function mapStudentRows(rows) {
    rows = rows.map(r => r.map(c => String(c == null ? '' : c).trim())).filter(r => r.some(c => c));
    if (!rows.length) return { error: 'ไฟล์ว่างเปล่า' };
    let col = { id: 0, name: 1, room: 2, no: 3, set: 4, first: -1, last: -1, prefix: -1 };
    let start = 0;
    const hasHeader = rows[0].some(c => /รหัส|เลขประจำตัว|ชื่อ|ห้อง|ชั้น|เลขที่|^(id|no|name|room|class)\b/i.test(c))
        && !rows[0].some(c => /\d/.test(c) && !/[ก-๙]/.test(c) && isValidStudentId(normalizeStudentId(c)));
    if (hasHeader) {
        col = { id: -1, name: -1, room: -1, no: -1, set: -1, first: -1, last: -1, prefix: -1 };
        rows[0].forEach((c, i) => {
            const t = c.replace(/\s/g, '').toLowerCase();
            if (/รหัส|เลขประจำตัว|^id$|studentid/.test(t)) { if (col.id < 0) col.id = i; }
            else if (/เลขที่|^no\.?$|^number$/.test(t)) { if (col.no < 0) col.no = i; }
            else if (/ชื่อ-?นามสกุล|ชื่อ-?สกุล|fullname|^name$/.test(t)) { if (col.name < 0) col.name = i; }
            else if (/คำนำหน้า|prefix|^title$/.test(t)) { if (col.prefix < 0) col.prefix = i; }
            else if (/^ชื่อ$|firstname|ชื่อจริง/.test(t)) { if (col.first < 0) col.first = i; }
            else if (/^นามสกุล$|^สกุล$|lastname/.test(t)) { if (col.last < 0) col.last = i; }
            else if (/ห้อง|ชั้น|room|class/.test(t)) { if (col.room < 0) col.room = i; }
            else if (/ชุด|set|exam/.test(t)) { if (col.set < 0) col.set = i; }
        });
        start = 1;
    }
    if (col.id < 0 || (col.name < 0 && col.first < 0)) return { error: 'ไม่พบคอลัมน์ "รหัสนักเรียน" และ "ชื่อ-นามสกุล" ในไฟล์' };
    const list = [], bad = [], seenIds = new Map(), dups = [];
    let skipped = 0;
    for (let i = start; i < rows.length; i++) {
        const r = rows[i];
        const id = normalizeStudentId(r[col.id]);
        const name = col.name >= 0
            ? r[col.name]
            : [col.prefix >= 0 ? r[col.prefix] : '', r[col.first], col.last >= 0 ? r[col.last] : ''].filter(Boolean).join(' ');
        const room = (col.room >= 0 && r[col.room]) ? r[col.room] : '-';
        const no = col.no >= 0 ? _digits(r[col.no]).replace(/[^0-9]/g, '') : '';
        const setId = col.set >= 0 ? resolveSetIdFromText(r[col.set]) : '';
        if (isValidStudentId(id) && name) {
            if (seenIds.has(id)) dups.push({ row: i + 1, id, first: seenIds.get(id) });
            else seenIds.set(id, i + 1);
            list.push({ id, name, room, no, setId });
        } else {
            skipped++;
            bad.push({ row: i + 1, raw: String(r[col.id] || ''), reason: !name ? 'ไม่มีชื่อ' : 'รหัสไม่ถูกต้อง (ต้องมี A-Z/0-9 อย่างน้อย 1 ตัว)' });
        }
    }
    return { list, skipped, bad, dups, total: rows.length - start };
}

function upsertStudents(list) {
    let added = 0, updated = 0;
    const chosen = getBulkSets();
    list.forEach(s => {
        const ex = findStudentById(s.id);
        if (ex) { ex.name = s.name; ex.room = s.room; if (s.no) ex.no = s.no; if (s.setId) addToSet(ex, s.setId); updated++; }
        else { appState.students.push({ id: s.id, name: s.name, room: s.room, no: s.no || '', setId: s.setId || '' }); added++; }
        const stu = findStudentById(s.id);
        chosen.forEach(id => addToSet(stu, id));
    });
    appState.students.sort((a, b) => a.id.localeCompare(b.id));
    saveToLocalStorage(false);
    updateHeaderSummaries();
    renderStudentsTable();
    populateStudentDropdowns();
    return { added, updated };
}

function loadXlsxLib() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
        sc.onload = resolve;
        sc.onerror = () => reject(new Error('โหลดตัวอ่าน Excel ไม่ได้ (ต้องมีอินเทอร์เน็ต) ลองบันทึกเป็น CSV แล้วอัปโหลดแทน'));
        document.head.appendChild(sc);
    });
}

async function handleStudentFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        let rows;
        if (/\.xlsx?$/i.test(file.name)) {
            await loadXlsxLib();
            const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
            rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
        } else {
            const buf = await file.arrayBuffer();
            let text;
            try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
            catch (e) { text = new TextDecoder('windows-874').decode(buf); }
            rows = parseDelimited(text);
        }
        const m = mapStudentRows(rows);
        if (m.error) { showToast(m.error, 'error'); return; }
        if (!m.list.length) { showToast('ไม่พบแถวที่ถูกต้อง (รหัสใช้ได้เฉพาะ A-Z, 0-9, -)', 'error'); return; }
        const r = upsertStudents(m.list);
        showToast(`นำเข้าจากไฟล์: เพิ่ม ${r.added} คน, อัปเดต ${r.updated} คน` + (m.skipped ? ` (ข้าม ${m.skipped} แถว)` : '') + (m.dups.length ? ` (รหัสซ้ำ ${m.dups.length} แถว)` : ''), 'success');
        showImportReport(m);
    } catch (e) {
        console.error(e);
        showToast('อ่านไฟล์ไม่สำเร็จ: ' + (e.message || e), 'error');
    }
}

function showImportReport(m) {
    const box = document.getElementById('student-import-report');
    if (!box) return;
    if (!m.skipped && !m.dups.length) { box.classList.add('hidden'); return; }
    const li = a => a.slice(0, 8).map(x => `<li>แถว ${x.row}: ${escHtml(x.raw !== undefined ? (x.raw || '(ว่าง)') : x.id)} — ${escHtml(x.reason || 'รหัสซ้ำกับแถว ' + x.first + ' (นับเป็นคนเดียวกัน ข้อมูลแถวหลังทับแถวก่อน)')}</li>`).join('');
    box.innerHTML = `<p class="font-semibold">ไฟล์มี ${m.total} แถว นำเข้าได้ ${m.list.length - m.dups.length} คนไม่ซ้ำ</p>` +
        (m.skipped ? `<p class="mt-1">ข้าม ${m.skipped} แถว:</p><ul class="list-disc ml-5">${li(m.bad)}</ul>` : '') +
        (m.dups.length ? `<p class="mt-1">รหัสซ้ำ ${m.dups.length} แถว:</p><ul class="list-disc ml-5">${li(m.dups)}</ul>` : '') +
        ((m.skipped > 8 || m.dups.length > 8) ? '<p class="mt-1 text-amber-700">แสดงเฉพาะ 8 รายการแรก</p>' : '');
    box.classList.remove('hidden');
}

function downloadStudentTemplate() {
    const csv = '\uFEFF' + 'รหัสนักเรียน,ชื่อ-นามสกุล,ห้อง,เลขที่\n67001,เด็กชายสมชาย ใจดี,ม.3/1,1\nKBS-2570-0002,เด็กหญิงสมหญิง รักเรียน,ม.3/1,2\nA12345,เด็กชายกิตติพงศ์ มุ่งมั่น,ม.3/2,1\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = 'student-template.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- พิมพ์กระดาษคำตอบเป็นชุด ----------
function populateBatchRooms() {
    const sel = document.getElementById('batch-room');
    if (!sel) return;
    const setSel = document.getElementById('batch-set');
    if (setSel && appState.sets) {
        setSel.innerHTML = '';
        appState.sets.forEach(x => setSel.add(new Option((x.id === appState.activeSetId ? appState.examName : x.examName) || 'ไม่ระบุชื่อ', x.id)));
        setSel.value = appState.activeSetId;
    }
    const list = sheetStudents();
    const prev = sel.value || '__all__';
    const rooms = {};
    list.forEach(s => { const r = s.room || '-'; rooms[r] = (rooms[r] || 0) + 1; });
    sel.innerHTML = `<option value="__all__">ทุกห้องในชุดนี้ (${list.length} คน)</option>`;
    Object.keys(rooms).sort((a, b) => a.localeCompare(b, 'th', { numeric: true })).forEach(r => {
        const o = document.createElement('option');
        o.value = r;
        o.textContent = `${r} (${rooms[r]} คน)`;
        sel.appendChild(o);
    });
    sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : '__all__';
    updateBatchInfo();
}

// นักเรียน 1 คนอยู่ได้หลายชุด: เก็บใน setId คั่นด้วยจุลภาค (คอลัมน์เดิมในชีต ไม่ต้องแก้ Apps Script)
function rawSetIds(s) { return String((s && s.setId) || '').split(',').filter(Boolean); }
function setsOf(s) { return rawSetIds(s).filter(id => (appState.sets || []).some(x => x.id === id)); }
function inSet(s, id) { return rawSetIds(s).includes(id); }
function addToSet(s, id) { if (!inSet(s, id)) s.setId = rawSetIds(s).concat(id).join(','); }
function removeFromSet(s, id) { s.setId = rawSetIds(s).filter(x => x !== id).join(','); }
function hasNoSet(s) { return !setsOf(s).length; }
function sheetStudents() { return (appState.students || []).filter(s => inSet(s, appState.activeSetId)); }
// ไม่มีรายชื่อในระบบเลย = ไม่ได้ใช้รายชื่อ จึงไม่บังคับ
function canTakeExam(id) {
    if (!(appState.students || []).length) return true;
    const s = findStudentById(id);
    return !!s && inSet(s, appState.activeSetId);
}

function getBatchList() {
    const v = document.getElementById('batch-room')?.value || '__all__';
    return sheetStudents().filter(s => v === '__all__' || (s.room || '-') === v).slice().sort(compareStudents);
}

function updateBatchInfo() {
    const el = document.getElementById('batch-info');
    if (!el) return;
    const n = getBatchList().length;
    el.textContent = n + ' แผ่น' + (!n && appState.students.length ? ' (ยังไม่มีนักเรียนในชุดนี้ เพิ่มได้ที่หน้ารายชื่อนักเรียน)' : '');
}

async function printBatchSheets() {
    const list = getBatchList();
    if (!list.length) { showToast('ไม่มีรายชื่อนักเรียนให้พิมพ์', 'warning'); return; }
    if (sheetLayout.studentId && !sheetLayout.studentIdRegion) {
        const odd = list.filter(x => idDigitString(x.id) === null);
        const f = idFormat();
        if (odd.length) showToast(`มี ${odd.length} คนที่รหัสไม่ตรงรูปแบบ "${f.prefix || '(ไม่มีตัวนำหน้า)'} + ตัวเลข ${f.digits} หลัก" (เช่น ${odd[0].id}) ตารางฝนรหัสของคนเหล่านี้จะว่าง ปรับรูปแบบรหัสด้านบนให้ตรงก่อนพิมพ์`, 'warning');
    }
    if (list.length > 300 && !confirm(`จะสร้างกระดาษคำตอบ ${list.length} แผ่น อาจใช้เวลานาน ดำเนินการต่อหรือไม่?`)) return;
    const btn = document.getElementById('btn-batch-print');
    const area = document.getElementById('batch-print-area');
    const fill = document.getElementById('batch-fill-id')?.checked !== false;
    const scale = list.length > 150 ? 1.5 : 2;
    btn.disabled = true;
    area.innerHTML = '';
    const c = document.createElement('canvas');
    try {
        for (let i = 0; i < list.length; i++) {
            const stu = list[i];
            c.width = Math.round(SHEET_W * scale);
            c.height = Math.round(SHEET_H * scale);
            c.getContext('2d').setTransform(scale, 0, 0, scale, 0, 0);
            drawOMRSheetOnCanvas(c, { filledStudentId: stu.id, studentInfo: stu, fillIdBubbles: fill });
            const img = new Image();
            img.src = c.toDataURL('image/png');
            await img.decode();
            const page = document.createElement('div');
            page.className = 'batch-page';
            page.appendChild(img);
            area.appendChild(page);
            btn.querySelector('span').textContent = `กำลังสร้าง ${i + 1}/${list.length}`;
            if (i % 4 === 3) await new Promise(r => setTimeout(r));
        }
        document.body.classList.add('batch-printing');
        await new Promise(r => setTimeout(r, 200));
        window.print();
    } catch (e) {
        console.error(e);
        showToast('สร้างชุดพิมพ์ไม่สำเร็จ: ' + (e.message || e), 'error');
        document.body.classList.remove('batch-printing');
        area.innerHTML = '';
    } finally {
        btn.disabled = false;
        btn.querySelector('span').textContent = 'พิมพ์ชุด / บันทึก PDF';
    }
}
window.addEventListener('afterprint', () => {
    if (document.body.classList.contains('batch-printing')) {
        document.body.classList.remove('batch-printing');
        const a = document.getElementById('batch-print-area');
        if (a) a.innerHTML = '';
    }
});

// ---------- รีเฟรชตารางสรุปผลอัตโนมัติ (ทำงานเฉพาะตอนอยู่ในหน้า "สรุปผลและส่งออก") ----------
const RESULTS_REFRESH_MS = 10000;
let _resTimer = null, _resRefreshing = false;
function resultsTabVisible() {
    const el = document.getElementById('tab-results');
    return !!el && !el.classList.contains('hidden');
}
async function pullResultsFromCloud() {
    if (!cloud.url || _syncPending || window._cloudPulling) return false;
    const d = await cloudCall('load');
    if (!d || !Array.isArray(d.results)) return false;
    if (_syncPending || window._cloudPulling) return false; // ระหว่างรอมีการแก้ในเครื่อง ให้รอบซิงก์จัดการ
    const before = JSON.stringify((appState.results || []).map(r => r.id));
    const delSet = new Set(pendingDeletes());
    const serverRes = d.results.filter(r => !delSet.has(r.id));
    const serverIds = new Set(serverRes.map(r => r.id));
    const pend = new Set(pendingIds());
    const localOnly = (appState.results || []).filter(r => pend.has(r.id) && !serverIds.has(r.id) && !delSet.has(r.id));
    appState.pendingResultIds = pendingIds().filter(id => !serverIds.has(id) && !delSet.has(id));
    appState.results = localOnly.concat(serverRes.slice().reverse());
    persistQuiet();
    if (localOnly.length) {
        cloudCall('addResults', { results: localOnly.slice().reverse() })
            .then(r => { if (r) unmarkPending(localOnly.map(x => x.id)); }).catch(() => {});
    }
    return before !== JSON.stringify(appState.results.map(r => r.id));
}
async function refreshResultsNow(manual) {
    if (_resRefreshing) return;
    if (!manual && (!resultsTabVisible() || document.visibilityState !== 'visible')) return;
    _resRefreshing = true;
    const btn = document.getElementById('btn-refresh-results');
    const lbl = document.getElementById('btn-refresh-results-label');
    const st = document.getElementById('results-refresh-status');
    if (btn) btn.disabled = true;
    if (lbl) lbl.textContent = 'กำลังรีเฟรช...';
    try {
        let changed = false;
        try { changed = await pullResultsFromCloud(); }
        catch (e) { if (manual) cloudError(e); else console.warn('auto refresh', e); }
        if (resultsTabVisible()) {
            if (changed || manual) { updateHeaderSummaries(); populateResultsRoomFilter(); renderResultsTable(); }
        }
        if (st) st.textContent = 'อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH') + ' · รีเฟรชอัตโนมัติทุก 10 วินาที';
    } finally {
        _resRefreshing = false;
        if (btn) btn.disabled = false;
        if (lbl) lbl.textContent = 'รีเฟรช';
    }
}
function startResultsAutoRefresh() {
    stopResultsAutoRefresh();
    _resTimer = setInterval(() => refreshResultsNow(false), RESULTS_REFRESH_MS);
}
function stopResultsAutoRefresh() {
    if (_resTimer) { clearInterval(_resTimer); _resTimer = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && resultsTabVisible()) refreshResultsNow(false); });

// ---------- ส่งออกคะแนนเป็น Google Sheets สาธารณะ ----------
function buildScoreTable() {
    const roomFilter = document.getElementById('filter-results-room')?.value || '';
    const items = filteredResultRecords(false).map(rec => {
        const stu = findStudentById(rec.studentId);
        return {
            rec,
            no: stu ? (stu.no || '') : '',
            name: stu ? stu.name : (rec.studentName || 'ไม่ระบุชื่อในระบบ'),
            room: stu ? (stu.room || '-') : (rec.studentRoom || '-')
        };
    }).filter(x => !roomFilter || x.room === roomFilter);
    items.sort((a, b) => compareStudents({ room: a.room, no: a.no, id: a.rec.studentId }, { room: b.room, no: b.no, id: b.rec.studentId }));
    const headers = ['ที่', 'เลขที่', 'รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน'];
    appState.subjects.forEach(sub => headers.push(sub.name + ' (คะแนน)'));
    headers.push('คะแนนรวม', 'คะแนนเต็ม', 'ตอบถูก (ข้อ)', 'ตอบผิด (ข้อ)', 'ไม่ฝน/โมฆะ (ข้อ)', 'เวลาที่ตรวจ', 'สถานะ');
    const rows = items.map((x, i) => {
        const r = [i + 1, x.no, String(x.rec.studentId), x.name, x.room];
        appState.subjects.forEach(sub => {
            const f = x.rec.subjectScores.find(s => s.id === sub.id || s.name === sub.name);
            r.push(f ? f.score : 0);
        });
        r.push(x.rec.totalScore, x.rec.maxScore, x.rec.correctCount, x.rec.wrongCount, x.rec.invalidCount, x.rec.timestamp, resultStatusText(x.rec));
        return r;
    });
    return { headers, rows, roomFilter };
}

async function exportPublicSheet() {
    if (!cloud.url) { showToast('ต้องเชื่อมต่อ Google Sheets ในหน้าตั้งค่าก่อน', 'warning'); return; }
    if (!setResults().length) { showToast('ยังไม่มีข้อมูลคะแนนสำหรับส่งออกครับ', 'warning'); return; }
    const t = buildScoreTable();
    if (!t.rows.length) { showToast('ไม่มีผลคะแนนในห้องที่เลือก', 'warning'); return; }
    if (!confirm('ไฟล์ที่สร้างจะ "ใครก็ตามที่มีลิงก์ดูได้" ซึ่งมีชื่อและคะแนนนักเรียน ต้องการดำเนินการต่อหรือไม่?')) return;
    const btn = document.getElementById('btn-export-public');
    const box = document.getElementById('public-export-box');
    btn.disabled = true;
    try {
        const title = (appState.examName || 'ผลสอบ') + (t.roomFilter ? ' - ' + t.roomFilter : '');
        const d = await cloudCall('exportPublic', { title, headers: t.headers, rows: t.rows, textCols: [2] });
        box.classList.remove('hidden');
        box.innerHTML = '';
        const msg = document.createElement('p');
        msg.className = 'font-semibold mb-2';
        msg.textContent = `ส่งออก ${t.rows.length} รายการแล้ว (ลิงก์เดิมจะอัปเดตทุกครั้งที่ส่งออกใหม่)`;
        const row = document.createElement('div');
        row.className = 'flex flex-wrap items-center gap-2';
        const inp = document.createElement('input');
        inp.readOnly = true; inp.value = d.url;
        inp.className = 'flex-1 min-w-[220px] bg-white border border-emerald-200 rounded-lg px-2.5 py-1.5 font-mono text-[11px]';
        const cp = document.createElement('button');
        cp.textContent = 'คัดลอกลิงก์';
        cp.className = 'bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-3 py-1.5 rounded-lg';
        cp.onclick = () => { inp.select(); (navigator.clipboard ? navigator.clipboard.writeText(d.url) : Promise.reject()).catch(() => document.execCommand('copy')); showToast('คัดลอกลิงก์แล้ว', 'success'); };
        const op = document.createElement('a');
        op.href = d.url; op.target = '_blank'; op.rel = 'noopener'; op.textContent = 'เปิดดู';
        op.className = 'bg-white border border-emerald-300 text-emerald-700 font-medium px-3 py-1.5 rounded-lg';
        row.append(inp, cp, op);
        box.append(msg, row);
        if (d.warning) {
            const w = document.createElement('p');
            w.className = 'mt-2 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5';
            w.textContent = 'สร้างไฟล์แล้ว แต่ยังไม่ได้เปิดแชร์ให้ทุกคน: ' + d.warning + ' (เปิดไฟล์แล้วกด แชร์ > ทุกคนที่มีลิงก์ > ผู้ดู ด้วยตนเองได้)';
            box.append(w);
            showToast('สร้างไฟล์แล้ว แต่ตั้งแชร์สาธารณะไม่สำเร็จ', 'warning');
        } else {
            showToast('ส่งออกเป็น Google Sheets สาธารณะเรียบร้อยแล้ว', 'success');
        }
    } catch (e) {
        console.error(e);
        showToast('ส่งออกไม่สำเร็จ: ' + (e.message || e) + ' (ตรวจว่าอัปเดต Code.gs เป็นเวอร์ชันใหม่และ deploy แล้ว)', 'error');
    } finally {
        btn.disabled = false;
    }
}



// =========================================================================
// รูปแบบกระดาษคำตอบ (อัปโหลดไฟล์ JSON ได้)
// =========================================================================
const LAYOUT_KEY = 'smart_omr_layout_v1';
const DEFAULT_LAYOUT = {
    name: 'มาตรฐาน',
    choices: 4,
    questionsPerColumn: 25,
    columnX: [110, 275, 440, 605],
    questionStartY: 365,
    rowGap: 26,
    choiceGap: 26,
    bubbleRadius: 8.2,
    studentId: { startX: 530, startY: 74, colGap: 32, rowGap: 18, radius: 6.5, digits: 5, prefix: '' },   // กล่องรหัสอยู่บนสุด
    absent: { x: 678, y: 273, r: 8.2 },   // ช่องขาดสอบ อยู่ใต้กล่องรหัสนักเรียน
    rowYs: null,
    choiceLabels: null,
    studentIdRegion: null,
    markers: {
        size: 28, tl: { x: 50, y: 50 }, tr: { x: 744, y: 50 }, bl: { x: 50, y: 1073 }, br: { x: 744, y: 1073 },
        // จุดหลักกลางซ้าย/ขวา และจุดย่อย 6 จุด (ช่องว่างระหว่างคอลัมน์คำตอบ บน/กลาง/ล่าง)
        ml: { x: 50, y: 561 }, mr: { x: 744, y: 561 },
        subSize: 16, sub: [{ x: 229, y: 344 }, { x: 559, y: 344 }, { x: 229, y: 561 }, { x: 559, y: 561 }, { x: 229, y: 1015 }, { x: 559, y: 1015 }]
    }
};
let sheetLayout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));

// ---------- รูปแบบรหัสนักเรียนบนกระดาษมาตรฐาน: ตัวนำหน้า (พิมพ์ไว้) + ตัวเลข N หลัก (ฝนเอง) ----------
// เช่น PRE70-0060 = ตัวนำหน้า "PRE70-" + 4 หลัก "0060"
function idFormat() {
    const L = sheetLayout.studentId;
    return L ? { digits: Math.max(1, Math.min(7, Math.round(L.digits || 5))), prefix: String(L.prefix || '').toUpperCase() } : null;
}
function idDigitString(id) {   // รหัสเต็ม -> สตริงตัวเลขที่ต้องฝน (null ถ้าไม่ตรงรูปแบบ)
    const f = idFormat();
    if (!f || id === null || id === undefined || id === '') return null;
    const s = String(id).toUpperCase();
    if (f.prefix && !s.startsWith(f.prefix)) return null;
    const rest = s.slice(f.prefix.length);
    if (!/^\d+$/.test(rest) || rest.length > f.digits) return null;
    return rest.padStart(f.digits, '0');
}
function idGeom() {
    const L = sheetLayout.studentId;
    if (!L) return null;
    const f = idFormat();
    const shift = f.digits < 5 ? (5 - f.digits) * L.colGap : 0;  // หลักน้อยกว่า 5: ชิดขวา เหลือที่ซ้ายไว้พิมพ์ตัวนำหน้า
    const startX = L.startX + shift;
    return { digits: f.digits, prefix: f.prefix, shift, startX, boxX0: L.startX - 30, boxW: (startX + (f.digits - 1) * L.colGap + 42) - (L.startX - 30) };
}
// คืนรายชื่อนักเรียนที่อยู่ในชุดข้อสอบปัจจุบัน (ถ้ามีคนระบุ setId ตรงกับชุดนี้ จะใช้เฉพาะกลุ่มนั้น; ถ้าไม่มีเลยจะ fallback ใช้ทั้งหมด)
function studentsInActiveSet() {
    return { list: sheetStudents(), filtered: true };
}

// ตรวจรูปแบบรหัสจากรายชื่อนักเรียนของชุดข้อสอบที่เปิดอยู่
function detectIdFormatFromStudents() {
    const { list, filtered } = studentsInActiveSet();
    const cnt = {};
    list.forEach(s => {
        const m = String(s.id).toUpperCase().match(/^(.*?)(\d+)$/);
        if (!m || m[2].length > 7) return;
        const k = m[1] + '|' + m[2].length;
        cnt[k] = (cnt[k] || 0) + 1;
    });
    const best = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
    if (!best) return null;
    const [prefix, d] = best.split('|');
    return { prefix, digits: Number(d), count: cnt[best], total: list.length, filtered };
}
function getLayoutCapacity() {
    return sheetLayout.columnX.length * sheetLayout.questionsPerColumn;
}

function validateLayout(input) {
    const errors = [];
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['ไฟล์ต้องเป็นออบเจ็กต์ JSON'] };
    const L = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    const num = (v, name, min, max) => {
        if (v === undefined) return null;
        if (typeof v !== 'number' || !isFinite(v) || v < min || v > max) { errors.push(`${name} ต้องเป็นตัวเลขระหว่าง ${min}-${max}`); return null; }
        return v;
    };
    if (typeof input.name === 'string' && input.name.trim()) L.name = input.name.trim().slice(0, 60);
    const ch = num(input.choices, 'choices', 2, 5);
    if (ch !== null) { if (!Number.isInteger(ch)) errors.push('choices ต้องเป็นจำนวนเต็ม'); else L.choices = ch; }
    const qpc = num(input.questionsPerColumn, 'questionsPerColumn', 5, 40);
    if (qpc !== null) { if (!Number.isInteger(qpc)) errors.push('questionsPerColumn ต้องเป็นจำนวนเต็ม'); else L.questionsPerColumn = qpc; }
    if (input.columnX !== undefined) {
        if (!Array.isArray(input.columnX) || input.columnX.length < 1 || input.columnX.length > 6 || !input.columnX.every(x => typeof x === 'number' && isFinite(x))) errors.push('columnX ต้องเป็นอาเรย์ตัวเลข 1-6 ค่า');
        else L.columnX = input.columnX.slice();
    }
    const qsy = num(input.questionStartY, 'questionStartY', 60, 700); if (qsy !== null) L.questionStartY = qsy;
    const rg = num(input.rowGap, 'rowGap', 12, 60); if (rg !== null) L.rowGap = rg;
    const cg = num(input.choiceGap, 'choiceGap', 12, 60); if (cg !== null) L.choiceGap = cg;
    const br = num(input.bubbleRadius, 'bubbleRadius', 4, 14); if (br !== null) L.bubbleRadius = br;
    if (input.rowYs !== undefined && input.rowYs !== null) {
        const ry = input.rowYs;
        if (!Array.isArray(ry) || ry.length !== L.questionsPerColumn || !ry.every(y => typeof y === 'number' && isFinite(y) && y > 60 && y < 1080)) errors.push('rowYs ต้องเป็นอาเรย์ตัวเลข (y) จำนวนเท่ากับ questionsPerColumn และอยู่ในช่วง 60-1080');
        else if (ry.some((y, i) => i > 0 && y <= ry[i - 1])) errors.push('rowYs ต้องเรียงจากบนลงล่าง');
        else L.rowYs = ry.slice();
    }
    if (input.choiceLabels !== undefined && input.choiceLabels !== null) {
        const cl = input.choiceLabels;
        if (!Array.isArray(cl) || cl.length < L.choices || !cl.every(x => typeof x === 'string' && x.length >= 1 && x.length <= 3)) errors.push('choiceLabels ต้องเป็นอาเรย์ข้อความสั้นๆ อย่างน้อยเท่ากับ choices');
        else L.choiceLabels = cl.slice(0, L.choices);
    }
    if (input.markers !== undefined) {
        const mk = input.markers, M = L.markers;
        const okPt = p => p && typeof p.x === 'number' && typeof p.y === 'number' && p.x > 10 && p.x < SHEET_W - 10 && p.y > 10 && p.y < SHEET_H - 10;
        if (!mk || typeof mk !== 'object') errors.push('markers ต้องเป็นออบเจ็กต์');
        else {
            if (mk.size !== undefined) { if (typeof mk.size === 'number' && mk.size >= 8 && mk.size <= 50) M.size = mk.size; else errors.push('markers.size ต้องเป็นตัวเลข 8-50'); }
            ['tl', 'tr', 'bl', 'br'].forEach(k => {
                if (mk[k] !== undefined) { if (okPt(mk[k])) M[k] = { x: mk[k].x, y: mk[k].y }; else errors.push(`markers.${k} ต้องมี x,y อยู่ในกระดาษ`); }
            });
            // layout ที่ระบุ markers เอง: จุดกลาง/จุดย่อยเป็นตัวเลือก ไม่ระบุ = ไม่มี (ไม่ใช้ค่าของกระดาษมาตรฐาน)
            delete M.ml; delete M.mr; delete M.sub; delete M.subSize;
            ['ml', 'mr'].forEach(k => {
                if (mk[k] !== undefined && mk[k] !== null) { if (okPt(mk[k])) M[k] = { x: mk[k].x, y: mk[k].y }; else errors.push(`markers.${k} ต้องมี x,y อยู่ในกระดาษ`); }
            });
            if (mk.sub !== undefined && mk.sub !== null) {
                if (!Array.isArray(mk.sub) || mk.sub.length > 16 || !mk.sub.every(okPt)) errors.push('markers.sub ต้องเป็นอาเรย์จุด x,y (ไม่เกิน 16 จุด) อยู่ในกระดาษ');
                else if (mk.sub.length) M.sub = mk.sub.map(p => ({ x: p.x, y: p.y }));
            }
            if (mk.subSize !== undefined) { if (typeof mk.subSize === 'number' && mk.subSize >= 6 && mk.subSize <= 40) M.subSize = mk.subSize; else errors.push('markers.subSize ต้องเป็นตัวเลข 6-40'); }
            else if (M.sub) M.subSize = Math.round(M.size * 0.6);
            if (!(M.tl.x < M.tr.x && M.bl.x < M.br.x && M.tl.y < M.bl.y && M.tr.y < M.br.y)) errors.push('markers ต้องเรียงเป็นมุมซ้ายบน ขวาบน ซ้ายล่าง ขวาล่าง');
            else if (M.tr.x - M.tl.x < SHEET_W * 0.4 || M.bl.y - M.tl.y < SHEET_H * 0.4) errors.push('จุดมาร์คห่างกันน้อยเกินไป (ต้องกว้าง/สูงอย่างน้อย 40% ของกระดาษ)');
        }
    }
    // ช่อง "ขาดสอบ" (กรรมการคุมสอบฝน): ระบุเองได้, null = ไม่มี, ไม่ระบุแต่ระบุ markers เอง = ไม่มี (กระดาษภายนอก)
    if (input.absent === null || (input.absent === undefined && input.markers !== undefined)) delete L.absent;
    else if (input.absent !== undefined) {
        const a = input.absent;
        const okA = a && ['x', 'y', 'r'].every(k => typeof a[k] === 'number' && isFinite(a[k])) && a.r >= 3 && a.r <= 14 && a.x > 20 && a.x < SHEET_W - 20 && a.y > 20 && a.y < SHEET_H - 20;
        if (!okA) errors.push('absent ต้องมี x,y,r (r 3-14) อยู่ในกระดาษ'); else L.absent = { x: a.x, y: a.y, r: a.r };
    }
    // ช่อง "ยกเลิกกระดาษคำตอบ": กติกาเหมือน absent
    if (input.cancel === null || (input.cancel === undefined && input.markers !== undefined)) delete L.cancel;
    else if (input.cancel !== undefined) {
        const a = input.cancel;
        const okC = a && ['x', 'y', 'r'].every(k => typeof a[k] === 'number' && isFinite(a[k])) && a.r >= 3 && a.r <= 14 && a.x > 20 && a.x < SHEET_W - 20 && a.y > 20 && a.y < SHEET_H - 20;
        if (!okC) errors.push('cancel ต้องมี x,y,r (r 3-14) อยู่ในกระดาษ'); else L.cancel = { x: a.x, y: a.y, r: a.r };
    }
    if (input.studentIdRegion !== undefined && input.studentIdRegion !== null) {
        const r = input.studentIdRegion;
        const ok = r && ['x', 'y', 'w', 'h'].every(k => typeof r[k] === 'number' && isFinite(r[k]))
            && r.x >= 0 && r.y >= 0 && r.w >= 30 && r.w <= 500 && r.h >= 10 && r.h <= 250 && r.x + r.w <= SHEET_W && r.y + r.h <= SHEET_H;
        if (!ok) errors.push('studentIdRegion ต้องมี x,y,w,h (w 30-500, h 10-250) และอยู่ในกระดาษ');
        else L.studentIdRegion = { x: r.x, y: r.y, w: r.w, h: r.h };
    }
    if (input.studentId === null) {
        L.studentId = null;
    } else if (input.studentId !== undefined) {
        const si = input.studentId;
        if (!si || typeof si !== 'object') errors.push('studentId ต้องเป็นออบเจ็กต์หรือ null');
        else {
            const m = [['startX', 520, 640], ['startY', 72, 150], ['colGap', 16, 50], ['rowGap', 12, 24], ['radius', 3, 10]];
            m.forEach(([k, a, b]) => { const v = num(si[k], 'studentId.' + k, a, b); if (v !== null) L.studentId[k] = v; });
            const dg = num(si.digits, 'studentId.digits', 1, 7);
            if (dg !== null) { if (!Number.isInteger(dg)) errors.push('studentId.digits ต้องเป็นจำนวนเต็ม'); else L.studentId.digits = dg; }
            if (si.fmtSet === true) L.studentId.fmtSet = true;
            if (si.fmtManual === true) L.studentId.fmtManual = true;
            if (si.prefix !== undefined) {
                const px = String(si.prefix).toUpperCase();
                if (!/^[A-Z0-9-]{0,12}$/.test(px)) errors.push('studentId.prefix ใช้ได้เฉพาะ A-Z 0-9 และ - ไม่เกิน 12 ตัว');
                else L.studentId.prefix = px;
            }
        }
    }
    // geometry checks (fit on the A4 sheet, bubbles must not overlap)
    if (!L.rowYs && L.rowGap < 2 * L.bubbleRadius + 2) errors.push('rowGap แคบเกินไปเมื่อเทียบกับ bubbleRadius (วงกลมจะชนกัน)');
    if (L.choiceGap < 2 * L.bubbleRadius + 2) errors.push('choiceGap แคบเกินไปเมื่อเทียบกับ bubbleRadius (วงกลมจะชนกัน)');
    if (L.studentId && L.studentId.rowGap < 2 * L.studentId.radius + 2) errors.push('studentId.rowGap แคบเกินไป');
    if (L.studentId && L.studentId.colGap < 2 * L.studentId.radius + 2) errors.push('studentId.colGap แคบเกินไป');
    const lastY = (L.rowYs ? L.rowYs[L.rowYs.length - 1] : L.questionStartY + (L.questionsPerColumn - 1) * L.rowGap) + L.bubbleRadius;
    if (L.rowYs) { for (let i = 1; i < L.rowYs.length; i++) if (L.rowYs[i] - L.rowYs[i - 1] < 2 * L.bubbleRadius + 2) { errors.push(`rowYs แถวที่ ${i} กับ ${i + 1} ชิดกันเกินไปเมื่อเทียบกับ bubbleRadius`); break; } }
    if (!L.rowYs && lastY > 1030) errors.push(`แถวสุดท้ายอยู่ต่ำเกินไป (y=${Math.round(lastY)} ต้องไม่เกิน 1030) ลด questionsPerColumn หรือ rowGap`);
    L.columnX.forEach((x, i) => {
        if (x < 75) errors.push(`columnX[${i}]=${x} ชิดขอบซ้ายเกินไป (ขั้นต่ำ 75)`);
        const right = x + (L.choices - 1) * L.choiceGap + L.bubbleRadius;
        if (right > SHEET_W - 45) errors.push(`columnX[${i}] ล้นขอบขวา (ขวาสุด x=${Math.round(right)} ต้องไม่เกิน ${SHEET_W - 45})`);
        if (i > 0) {
            const prevRight = L.columnX[i - 1] + (L.choices - 1) * L.choiceGap + L.bubbleRadius;
            if (x - 18 < prevRight + 4) errors.push(`คอลัมน์ที่ ${i} กับ ${i + 1} ชนกัน เพิ่มระยะ columnX`);
        }
    });
    if (L.studentId) {
        const idBottom = L.studentId.startY + 9 * L.studentId.rowGap + 16;
        if (idBottom > 322) errors.push(`ตารางรหัสนักเรียนยาวเกินไป (ล่างสุด y=${Math.round(idBottom)} ต้องไม่เกิน 322)`);
        if (L.studentId.startX + (Math.max(5, L.studentId.digits || 5) - 1) * L.studentId.colGap + 42 > SHEET_W - 25) errors.push('ตารางรหัสนักเรียนล้นขอบขวา (ลดจำนวนหลักหรือ colGap)');
    }
    if (!errors.length && L.name === 'มาตรฐาน' && !L.markers.ml && !L.markers.mr && !L.markers.sub) {
        const D = DEFAULT_LAYOUT.markers, M = L.markers;
        if (M.size === D.size && ['tl', 'tr', 'bl', 'br'].every(k => M[k].x === D[k].x && M[k].y === D[k].y)) {
            M.ml = { x: D.ml.x, y: D.ml.y }; M.mr = { x: D.mr.x, y: D.mr.y };
            M.sub = D.sub.map(p => ({ x: p.x, y: p.y })); M.subSize = D.subSize;
        }
    }
    if (!errors.length && L.name === 'มาตรฐาน' && !L.absent && input && input.absent === undefined && input.markers !== undefined) {
        const D = DEFAULT_LAYOUT.markers, M = L.markers;
        if (M.size === D.size && ['tl', 'tr', 'bl', 'br'].every(k => M[k].x === D[k].x && M[k].y === D[k].y)) L.absent = Object.assign({}, DEFAULT_LAYOUT.absent);
    }
    // ย้ายตำแหน่งจากแบบมาตรฐานรุ่นเก่า (รหัสอยู่ล่าง/ช่องขาดสอบอยู่บนหรือข้างชื่อ) -> รหัสอยู่บน ช่องขาดสอบอยู่ใต้
    if (L.name === 'มาตรฐาน' && L.studentId && L.studentId.startY === 132 && L.absent
        && ((L.absent.x === 678 && L.absent.y === 41) || (L.absent.x === 436 && L.absent.y === 88))) {
        L.studentId.startY = DEFAULT_LAYOUT.studentId.startY;
        L.absent = Object.assign({}, DEFAULT_LAYOUT.absent);
    }
    if (L.name === 'มาตรฐาน') delete L.cancel;   // แบบมาตรฐานไม่มีช่อง "ยกเลิกกระดาษคำตอบ" แล้ว
    return errors.length ? { ok: false, errors } : { ok: true, layout: L };
}

// ---------- อ่านตำแหน่งจุดและข้อจากกระดาษคำตอบภายนอก (PDF หรือรูปสแกนตรง กระดาษเปล่า) ----------
function blobsOf(gray, w, h, thr) {
    const seen = new Uint8Array(w * h), out = [], st = [];
    for (let i = 0; i < w * h; i++) {
        if (seen[i] || gray[i] >= thr) continue;
        let n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
        st.push(i); seen[i] = 1;
        while (st.length) {
            const p = st.pop(), x = p % w, y = (p - x) / w;
            n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
                if (q >= 0 && q < w * h && !seen[q] && gray[q] < thr) { seen[q] = 1; st.push(q); }
            }
        }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        out.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: bw, h: bh, fill: n / (bw * bh) });
    }
    return out;
}
const median = a => a.slice().sort((p, q) => p - q)[a.length >> 1];

function detectLayout(page) {   // page: 794x1123 canvas
    const W = page.width, H = page.height;
    const gray = toGrayscale(page.getContext('2d').getImageData(0, 0, W, H));
    const K = 2; // พิกัดผลลัพธ์อิง 794x1123
    const rings = blobsOf(gray, W, H, 232).filter(b => b.w >= 20 && b.w <= 60 && b.h >= 20 && b.h <= 60 && b.w / b.h > 0.85 && b.w / b.h < 1.18 && b.fill < 0.5);
    if (rings.length < 8) throw new Error('หาวงกลมคำตอบไม่เจอ ใช้ไฟล์ PDF หรือภาพสแกนตรงของกระดาษเปล่า');
    const dia = median(rings.map(b => b.w));
    const good = rings.filter(b => Math.abs(b.w - dia) <= dia * 0.12).sort((a, b) => a.y - b.y || a.x - b.x);
    const rows = [];
    good.forEach(b => { const r = rows[rows.length - 1]; if (r && Math.abs(b.y - r[0].y) < dia / 2) r.push(b); else rows.push([b]); });
    const groups = [];
    rows.forEach(r => {
        r.sort((a, b) => a.x - b.x);
        const gaps = r.slice(1).map((b, i) => b.x - r[i].x);
        const small = Math.min(...gaps.filter(g => g > dia * 0.9));
        let g = [r[0]];
        for (let i = 1; i < r.length; i++) {
            if (r[i].x - r[i - 1].x < small * 1.2) g.push(r[i]); else { groups.push(g); g = [r[i]]; }
        }
        groups.push(g);
    });
    const count = {};
    groups.forEach(g => { if (g.length >= 2 && g.length <= 5) count[g.length] = (count[g.length] || 0) + 1; });
    const choices = Number(Object.keys(count).sort((a, b) => count[b] - count[a])[0]);
    const full = groups.filter(g => g.length === choices);
    if (!full.length) throw new Error('จัดกลุ่มตัวเลือกไม่ได้');
    const cluster = vals => {
        const out = [];
        vals.sort((a, b) => a - b).forEach(v => { const c = out[out.length - 1]; if (c && v - c[c.length - 1] < dia / 2) c.push(v); else out.push([v]); });
        return out.map(median);
    };
    const columnX = cluster(full.map(g => g[0].x));
    const rowYs = cluster(full.map(g => g[0].y));
    const perCol = columnX.map(x => full.filter(g => Math.abs(g[0].x - x) < dia / 2).length);

    const squares = blobsOf(gray, W, H, 100).filter(b => b.w >= 14 && b.w <= 80 && b.w / b.h > 0.85 && b.w / b.h < 1.18 && b.fill > 0.92);
    const gap = median(full.map(g => (g[choices - 1].x - g[0].x) / (choices - 1)));
    const gx0 = columnX[0], gx1 = columnX[columnX.length - 1] + (choices - 1) * gap, gy0 = rowYs[0], gy1 = rowYs[rowYs.length - 1];
    const corner = (left, top) => {
        const c = squares.filter(b => (left ? b.x < gx0 : b.x > gx1) && (top ? b.y < gy0 + dia : b.y > gy1 - dia));
        c.sort((a, b) => Math.hypot(a.x - (left ? gx0 : gx1), a.y - (top ? gy0 : gy1)) - Math.hypot(b.x - (left ? gx0 : gx1), b.y - (top ? gy0 : gy1)));
        if (!c.length) throw new Error('ไม่พบสี่เหลี่ยมดำครบ 4 มุมรอบตารางคำตอบ');
        return c[0];
    };
    const m = [corner(true, true), corner(false, true), corner(true, false), corner(false, false)];
    const pt = b => ({ x: +(b.x / K).toFixed(1), y: +(b.y / K).toFixed(1) });
    // จุดหลักกลางซ้าย/ขวา (ขนาดเท่าจุดมุม อยู่กึ่งกลางความสูง) และจุดย่อย (สี่เหลี่ยมทึบเล็กกว่า อยู่ระหว่างกลุ่มคำตอบ)
    const mainSize = median(m.map(b => b.w));
    const midY = (m[0].y + m[2].y) / 2, spanY = m[2].y - m[0].y;
    const pickMid = left => {
        const refX = left ? (m[0].x + m[2].x) / 2 : (m[1].x + m[3].x) / 2;
        const c = squares.filter(b => !m.includes(b) && Math.abs(b.w - mainSize) <= mainSize * 0.2 && Math.abs(b.x - refX) <= mainSize && Math.abs(b.y - midY) < spanY * 0.2);
        c.sort((a, b) => Math.abs(a.y - midY) - Math.abs(b.y - midY));
        return c[0] || null;
    };
    const ml = pickMid(true), mr = pickMid(false);
    let subs = squares.filter(b => !m.includes(b) && b !== ml && b !== mr && b.w <= mainSize * 0.85 && b.w >= mainSize * 0.4
        && b.x > gx0 - dia * 2 && b.x < gx1 + dia * 2 && b.y > m[0].y - mainSize && b.y < m[2].y + mainSize);
    if (subs.length > 16) subs = [];
    subs.sort((a, b) => Math.round(a.y / 30) - Math.round(b.y / 30) || a.x - b.x);
    const markers = { size: Math.round(mainSize / K), tl: pt(m[0]), tr: pt(m[1]), bl: pt(m[2]), br: pt(m[3]) };
    if (ml) markers.ml = pt(ml);
    if (mr) markers.mr = pt(mr);
    if (subs.length) { markers.sub = subs.map(pt); markers.subSize = Math.max(6, Math.round(median(subs.map(b => b.w)) / K)); }
    return {
        total: perCol.reduce((a, b) => a + b, 0),
        layout: {
            name: 'อ่านจากกระดาษภายนอก', choices, questionsPerColumn: rowYs.length,
            columnX: columnX.map(v => +(v / K).toFixed(1)), rowYs: rowYs.map(v => +(v / K).toFixed(1)),
            choiceGap: +(gap / K).toFixed(2), bubbleRadius: +(Math.min(dia / 2, gap * 0.42) / K).toFixed(1), studentId: null,
            markers
        }
    };
}

async function handleSheetTemplate(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        const page = document.createElement('canvas');
        page.width = 1588; page.height = 2246;
        const g = page.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, page.width, page.height);
        if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
            const base = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
            if (!window.pdfjsLib) await loadScriptOnce(base + 'pdf.min.js');
            pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
            const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
            const p = await doc.getPage(1), v = p.getViewport({ scale: 1 });
            const full = document.createElement('canvas');
            const view = p.getViewport({ scale: page.width / v.width });
            full.width = Math.round(view.width); full.height = Math.round(view.height);
            await p.render({ canvasContext: full.getContext('2d'), viewport: view }).promise;
            g.drawImage(full, 0, 0, page.width, page.height);
        } else {
            const bmp = await createImageBitmap(file);
            g.drawImage(bmp, 0, 0, page.width, page.height);
            bmp.close();
        }
        const found = detectLayout(page);
        const checked = validateLayout(found.layout);
        if (!checked.ok) throw new Error(checked.errors.slice(0, 2).join(' / '));
        const L = found.layout;
        g.strokeStyle = '#e11d48'; g.lineWidth = 3;
        L.columnX.forEach(x => L.rowYs.forEach(y => {
            for (let i = 0; i < L.choices; i++) { g.beginPath(); g.arc((x + i * L.choiceGap) * 2, y * 2, L.bubbleRadius * 2, 0, 7); g.stroke(); }
        }));
        allMarkerSpecs(L.markers).forEach(s => g.strokeRect((s.x - s.size / 2) * 2 - 3, (s.y - s.size / 2) * 2 - 3, s.size * 2 + 6, s.size * 2 + 6));
        const _mainN = 4 + (L.markers.ml ? 1 : 0) + (L.markers.mr ? 1 : 0), _subN = (L.markers.sub || []).length;
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0f172a;display:flex;flex-direction:column;padding:12px;gap:8px;color:#fff';
        box.innerHTML = `<p style="text-align:center;font-size:13px">พบ ${found.total} ข้อ ข้อละ ${L.choices} ตัวเลือก · จุดมาร์กหลัก ${_mainN} จุด · จุดย่อย ${_subN} จุด ตรวจว่ากรอบแดงตรงกับกระดาษ</p><div style="flex:1;min-height:0;display:flex;justify-content:center"></div><button type="button" style="padding:12px;border-radius:12px;background:#059669">ใช้รูปแบบนี้</button><button type="button" style="padding:8px">ยกเลิก</button>`;
        page.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain';
        box.children[1].appendChild(page);
        box.children[2].onclick = () => {
            const capacity = Math.min(100, L.columnX.length * L.questionsPerColumn);
            if (getTotalQuestions() > capacity) {
                if (!confirm(`ชุด "${appState.examName}" มี ${getTotalQuestions()} ข้อ แต่กระดาษนี้มี ${found.total} ข้อ\n\nสร้างชุดข้อสอบใหม่ ${found.total} ข้อสำหรับกระดาษนี้หรือไม่? (ชุดเดิมไม่เปลี่ยน)`)) return;
                addSet(false);
                appState.subjects = [{ id: 'sub_' + Date.now(), name: 'วิชาที่ 1', start: 1, end: found.total, pointsPerQ: 1 }];
                ensureAnswerKeysPopulated();
            }
            const err = applyLayout(checked.layout, false);
            if (err) { alert(err); return; }
            box.remove();
            showToast('ใช้รูปแบบใหม่และจุดอ่านรหัสแล้ว', 'success');
        };
        box.children[3].onclick = () => box.remove();
        document.body.appendChild(box);

        // ลากกรอบกำหนดจุดอ่านรหัสนักเรียน (OCR) บนภาพตัวอย่าง
        const base = document.createElement('canvas');
        base.width = page.width; base.height = page.height;
        base.getContext('2d').drawImage(page, 0, 0);
        let region = Object.assign({}, sheetLayout.studentIdRegion || { x: 674, y: 3, w: 116, h: 78 });
        const drawRegion = () => {
            g.drawImage(base, 0, 0);
            g.strokeStyle = '#2563eb'; g.lineWidth = 6;
            g.strokeRect(region.x * 2, region.y * 2, region.w * 2, region.h * 2);
            checked.layout.studentIdRegion = Object.assign({}, region);
        };
        const at = ev => {
            const r = page.getBoundingClientRect();
            const k = Math.min(r.width / page.width, r.height / page.height);
            const clamp = (v, max) => Math.max(0, Math.min(max, v));
            return { x: clamp((ev.clientX - r.left - (r.width - page.width * k) / 2) / k / 2, 794),
                     y: clamp((ev.clientY - r.top - (r.height - page.height * k) / 2) / k / 2, 1123) };
        };
        let start = null, previous = null;
        page.style.touchAction = 'none';
        page.style.cursor = 'crosshair';
        page.onpointerdown = ev => { start = at(ev); previous = region; page.setPointerCapture(ev.pointerId); };
        page.onpointermove = ev => {
            if (!start) return;
            const p = at(ev);
            region = { x: Math.round(Math.min(start.x, p.x)), y: Math.round(Math.min(start.y, p.y)),
                       w: Math.round(Math.abs(p.x - start.x)), h: Math.round(Math.abs(p.y - start.y)) };
            drawRegion();
        };
        page.onpointerup = page.onpointercancel = () => {
            if (!start) return;
            start = null;
            if (region.w < 30 || region.h < 10 || region.w > 500 || region.h > 250) { region = previous; drawRegion(); }
        };
        drawRegion();
        box.children[0].textContent += ' · ลากกรอบสีน้ำเงินคลุมรหัสนักเรียน';
    } catch (e) {
        console.error(e);
        showToast('อ่านกระดาษคำตอบไม่สำเร็จ: ' + (e.message || e), 'error');
    }
}

function renderLayoutInfo() {
    renderIdFormatCard();
    renderSheetStyleCard();
    const n = document.getElementById('layout-name');
    if (!n) return;
    n.textContent = sheetLayout.name;
    document.getElementById('layout-summary').textContent =
        `${sheetLayout.choices} ตัวเลือก · ${sheetLayout.questionsPerColumn} ข้อ/คอลัมน์ · ${sheetLayout.columnX.length} คอลัมน์ (รองรับสูงสุด ${getLayoutCapacity()} ข้อ)` + (sheetLayout.studentId ? '' : ' · ไม่มีตารางฝนรหัส') + (sheetLayout.studentIdRegion ? ' · อ่านรหัสจากมุมกระดาษ (OCR)' : (sheetLayout.studentId ? '' : ' (เลือกนักเรียนเองหลังสแกน)'));
}

// ถ้ายังไม่เคยตั้งรูปแบบรหัส และรายชื่อส่วนใหญ่ (>=80%) เป็นรูปแบบเดียวกัน: ตั้งให้อัตโนมัติ เพื่อให้ฝนรหัสบนกระดาษได้ตรงกับรหัสจริง
// ---------- หัวกระดาษและพื้นหลังของกระดาษมาตรฐาน ----------
const SHEET_ART_KEY = 'smart_omr_sheet_art_v1';
const SHEET_ART = { logo: null, banner: null, bg: null, top: null, bottom: null };     // Image ที่ถอดรหัสแล้ว (เก็บในเครื่องนี้เท่านั้น)
let _sheetArtData = { logo: '', banner: '', bg: '', top: '', bottom: '' };          // dataURL ที่เก็บใน localStorage
const DEFAULT_SHEET_STYLE = { project: '', title: 'กระดาษคำตอบ', subtitle: 'ANSWER SHEET (OMR)', bg: 'none', bgOpacity: 0.25, tint: '#ffffff', c1: '#1e3a8a', c2: '#d4a017', extra: '', footer: '', titleSize: 0, align: 'auto', overText: false };
function sheetStyle() { return Object.assign({}, DEFAULT_SHEET_STYLE, appState.sheetStyle || {}); }

function loadSheetArt() {
    try {
        _sheetArtData = Object.assign({ logo: '', banner: '', bg: '', top: '', bottom: '' }, JSON.parse(localStorage.getItem(SHEET_ART_KEY) || '{}'));
    } catch (e) { _sheetArtData = { logo: '', banner: '', bg: '', top: '', bottom: '' }; }
    ['logo', 'banner', 'bg', 'top', 'bottom'].forEach(k => {
        if (!_sheetArtData[k]) return;
        const im = new Image();
        im.onload = () => { SHEET_ART[k] = im; renderSheetStyleCard(); if (typeof renderAnswerSheetCanvas === 'function') renderAnswerSheetCanvas(); };
        im.src = _sheetArtData[k];
    });
}
function persistSheetArt() {
    try { localStorage.setItem(SHEET_ART_KEY, JSON.stringify(_sheetArtData)); return true; }
    catch (e) { showToast('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม ใช้รูปที่เล็กลง', 'error'); return false; }
}
async function uploadSheetArt(kind, input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    try {
        const url = URL.createObjectURL(file);
        const img = new Image(); img.src = url;
        if (img.decode) await img.decode(); else await new Promise((ok, no) => { img.onload = ok; img.onerror = no; });
        const maxDim = kind === 'logo' ? 220 : ((kind === 'banner' || kind === 'top' || kind === 'bottom') ? 1400 : 1100);
        const k = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = c.getContext('2d');
        if (kind !== 'logo') { g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); }
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        let data = kind === 'logo' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.82);
        if (data.length > 700000 && kind !== 'logo') data = c.toDataURL('image/jpeg', 0.6);
        if (data.length > 900000) { showToast('รูปใหญ่เกินไป ใช้รูปที่เล็กลง', 'error'); return; }
        const prev = _sheetArtData[kind];
        _sheetArtData[kind] = data;
        if (!persistSheetArt()) { _sheetArtData[kind] = prev; return; }
        const im = new Image();
        im.onload = () => { SHEET_ART[kind] = im; if (kind === 'bg' && sheetStyle().bg !== 'image') { appState.sheetStyle = Object.assign({}, appState.sheetStyle, { bg: 'image' }); saveToLocalStorage(false); }
            if ((kind === 'top' || kind === 'bottom') && sheetStyle().bg !== 'banner') { appState.sheetStyle = Object.assign({}, appState.sheetStyle, { bg: 'banner' }); saveToLocalStorage(false); } renderSheetStyleCard(); renderAnswerSheetCanvas(); };
        im.src = data;
    } catch (e) { console.error(e); showToast('เปิดรูปนี้ไม่ได้ ลองไฟล์ JPG หรือ PNG', 'error'); }
}
function removeSheetArt(kind) {
    _sheetArtData[kind] = ''; SHEET_ART[kind] = null;
    persistSheetArt();
    renderSheetStyleCard(); renderAnswerSheetCanvas();
}
function onSheetStyleChange() {
    const v = id => document.getElementById(id);
    appState.sheetStyle = {
        project: v('ss-project').value, title: v('ss-title').value, subtitle: v('ss-subtitle').value,
        bg: v('ss-bg').value, bgOpacity: Number(v('ss-opacity').value) / 100, tint: v('ss-tint').value, c1: v('ss-c1').value, c2: v('ss-c2').value,
        extra: v('ss-extra').value, footer: v('ss-footer').value, titleSize: Number(v('ss-tsize').value) || 0, align: v('ss-align').value, overText: v('ss-overtext').checked,
        pos: (appState.sheetStyle && appState.sheetStyle.pos) || undefined
    };
    saveToLocalStorage(false);
    renderSheetStyleCard(true);
    renderAnswerSheetCanvas();
}
function resetSheetStyle() {
    if (!confirm('คืนค่าหัวกระดาษและพื้นหลังเป็นค่าเริ่มต้น (รูปที่อัปโหลดจะถูกลบด้วย) ใช่หรือไม่?')) return;
    appState.sheetStyle = null;
    _sheetArtData = { logo: '', banner: '', bg: '', top: '', bottom: '' }; SHEET_ART.logo = SHEET_ART.banner = SHEET_ART.bg = SHEET_ART.top = SHEET_ART.bottom = null;
    persistSheetArt(); saveToLocalStorage(false);
    renderSheetStyleCard(); renderAnswerSheetCanvas();
}

// ---------- ปรับตำแหน่ง/ขนาดภาพพื้นหลังและแบนเนอร์ ----------
function renderPosControls() {
    const v = id => document.getElementById(id);
    if (!v('pp-kind')) return;
    const kind = v('pp-kind').value, p = getArtPos(kind), has = kind === 'content' || !!SHEET_ART[kind];
    v('pp-s').min = kind === 'content' ? 50 : 30; v('pp-s').max = kind === 'content' ? 120 : 300;
    v('pp-fit').value = p.fit; v('pp-fit').classList.toggle('hidden', kind !== 'bg');
    v('pp-s').value = p.s; v('pp-x').value = p.x; v('pp-y').value = p.y;
    v('pp-s-val').textContent = p.s + '%'; v('pp-x-val').textContent = p.x + 'px'; v('pp-y-val').textContent = p.y + 'px';
    ['pp-s', 'pp-x', 'pp-y', 'pp-fit'].forEach(id => { v(id).disabled = !has; });
    v('pp-hint').textContent = kind === 'content'
        ? 'ย่อ/เลื่อนจุดมาร์ก หัวกระดาษ และช่องฝนทั้งชุดพร้อมกัน ให้พ้นส่วนที่เป็นภาพ (พื้นหลังอยู่กับที่) · ระบบอ่านหาจุดมาร์กจากภาพถ่ายเอง กระดาษที่พิมพ์ไว้ก่อนปรับจึงยังอ่านได้'
        : has ? 'เลื่อน/ย่อขยายภาพให้ส่วนที่เป็นลวดลายอยู่นอกพื้นที่ฝนวงกลมและช่องกรอกข้อมูล แล้วสแกนทดสอบก่อนพิมพ์จริง'
        : 'ยังไม่ได้อัปโหลดภาพชนิดนี้ (อัปโหลดจากปุ่มด้านบนก่อน)';
}
let _posRaf = 0;
function repaintSheetSoon() {
    cancelAnimationFrame(_posRaf);
    _posRaf = requestAnimationFrame(() => { if (typeof renderAnswerSheetCanvas === 'function') renderAnswerSheetCanvas(); });
}
function onPosChange() {
    const v = id => document.getElementById(id);
    const kind = v('pp-kind').value;
    setArtPos(kind, { fit: v('pp-fit').value, s: Number(v('pp-s').value), x: Number(v('pp-x').value), y: Number(v('pp-y').value) });
    renderPosControls();   // แสดงค่าจริงหลังจำกัดขอบ
    saveToLocalStorage(false);
    repaintSheetSoon();
}
function resetPos() {
    const kind = document.getElementById('pp-kind').value;
    setArtPos(kind, { fit: 'cover', s: 100, x: 0, y: 0 });
    saveToLocalStorage(false); renderPosControls(); repaintSheetSoon();
}
let _posDragBound = false, _posDrag = null;
function togglePosDrag() {
    const on = document.getElementById('pp-drag').checked;
    const box = document.getElementById('printable-sheet-container');
    if (!box) return;
    box.style.cursor = on ? 'move' : '';
    box.style.touchAction = on ? 'none' : '';
    if (on && !_posDragBound) {
        _posDragBound = true;
        box.addEventListener('pointerdown', e => {
            if (!document.getElementById('pp-drag').checked) return;
            const kind = document.getElementById('pp-kind').value;
            if (kind !== 'content' && !SHEET_ART[kind]) { showToast('ยังไม่ได้อัปโหลดภาพชนิดนี้', 'warning'); return; }
            const p = getArtPos(kind);
            _posDrag = { kind, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, k: SHEET_W / box.getBoundingClientRect().width };
            box.setPointerCapture(e.pointerId); e.preventDefault();
        });
        box.addEventListener('pointermove', e => {
            if (!_posDrag) return;
            setArtPos(_posDrag.kind, { x: Math.round(_posDrag.ox + (e.clientX - _posDrag.sx) * _posDrag.k), y: Math.round(_posDrag.oy + (e.clientY - _posDrag.sy) * _posDrag.k) });
            renderPosControls(); repaintSheetSoon();
        });
        const end = () => { if (_posDrag) { _posDrag = null; saveToLocalStorage(false); } };
        box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    }
}

let _warnedNoBg = false;
function renderSheetStyleCard(fromInput) {
    const v = id => document.getElementById(id);
    if (!v('ss-title')) return;
    const st = sheetStyle();
    if (!fromInput) {
        v('ss-project').value = st.project; v('ss-title').value = st.title; v('ss-subtitle').value = st.subtitle;
        v('ss-bg').value = st.bg; v('ss-opacity').value = Math.round(st.bgOpacity * 100); v('ss-tint').value = st.tint; v('ss-c1').value = st.c1; v('ss-c2').value = st.c2;
        v('ss-extra').value = st.extra; v('ss-footer').value = st.footer; v('ss-align').value = st.align; v('ss-overtext').checked = !!st.overText;
        v('ss-tsize').value = st.titleSize || (st.bg === 'banner' ? 29 : 26);
    }
    v('ss-opacity-val').textContent = Math.round(Number(v('ss-opacity').value)) + '%';
    v('ss-tsize-val').textContent = v('ss-tsize').value + 'px';
    ['logo', 'banner', 'bg', 'top', 'bottom'].forEach(k => v('ss-rm-' + k).classList.toggle('hidden', !SHEET_ART[k]));
    if (typeof renderPosControls === 'function') renderPosControls();
    const heavy = st.bg !== 'none' && st.bgOpacity > 0.35;
    const note = v('ss-note');
    note.className = 'text-[11px] ' + (heavy ? 'text-amber-700 font-medium' : 'text-slate-400');
    note.textContent = heavy ? 'ความเข้มพื้นหลังสูง อาจทำให้อ่านวงกลมผิดพลาด แนะนำไม่เกิน 35% และสแกนทดสอบก่อนพิมพ์จริง'
        : 'รูปที่อัปโหลดเก็บในเครื่องนี้เท่านั้น (ไม่ซิงก์ขึ้น Google Sheets) ส่วนข้อความหัวกระดาษซิงก์ตามปกติ · ภาพแบนเนอร์จะถูกทำให้จางตามแถบความเข้ม (ถ้าอัปโหลดแบนเนอร์บน จะไม่วาดข้อความหัวกระดาษทับ) · ควรสแกนทดสอบ 1 แผ่นก่อนพิมพ์ทั้งชุด';
    // เลือกรูปเต็มหน้าแต่เครื่องนี้ยังไม่มีรูปในช่องนั้น: บอกให้ชัด ไม่ปล่อยให้เป็นหน้าขาว
    if (st.bg === 'image' && !_sheetArtData.bg) {
        note.className = 'text-xs text-rose-700 font-bold';
        note.textContent = 'ยังไม่มีรูปพื้นหลังเต็มหน้าในเครื่องนี้ กด "อัปโหลด" ที่หัวข้อ "ภาพพื้นหลังเต็มหน้า" (รูปแบนเนอร์เป็นคนละช่อง และรูปไม่ซิงก์ข้ามเครื่อง)';
        if (fromInput && !_warnedNoBg) { _warnedNoBg = true; showToast(note.textContent, 'warning'); }
    } else _warnedNoBg = false;
}



// ---------- ย่อ/ขยายพรีวิวกระดาษคำตอบ ----------
const SHEET_ZOOM_KEY = 'smart_omr_sheet_zoom';
let _sheetZoom = null;      // null = พอดีความกว้าง
let _zoomRenderTimer = null;
try { const z = Number(localStorage.getItem(SHEET_ZOOM_KEY)); if (z >= 30 && z <= 200) _sheetZoom = z; } catch (e) {}
function fitZoomValue() {
    const vp = document.getElementById('sheet-zoom-viewport');
    const w = vp ? vp.clientWidth - (window.innerWidth >= 640 ? 48 : 24) : 0;
    if (w <= 0) return 100;
    return Math.max(30, Math.min(200, Math.floor(w / SHEET_W * 100)));
}
function effectiveSheetZoom() { return _sheetZoom || fitZoomValue(); }
function applySheetZoom() {
    const box = document.getElementById('sheet-zoom-box'), cont = document.getElementById('printable-sheet-container');
    if (!box || !cont) return;
    const zp = effectiveSheetZoom(), z = zp / 100;
    box.style.width = Math.round(SHEET_W * z) + 'px'; box.style.height = Math.round(SHEET_H * z) + 'px';
    cont.style.transform = `scale(${z})`;
    const s = document.getElementById('sheet-zoom'), l = document.getElementById('sheet-zoom-val');
    if (s) s.value = zp;
    if (l) l.textContent = zp + '%' + (_sheetZoom ? '' : ' (พอดี)');
    clearTimeout(_zoomRenderTimer);
    _zoomRenderTimer = setTimeout(() => { if (typeof renderAnswerSheetCanvas === 'function') renderAnswerSheetCanvas(); }, 120);
}
function setSheetZoom(v) {
    _sheetZoom = Math.max(30, Math.min(200, Math.round(Number(v) || 100)));
    try { localStorage.setItem(SHEET_ZOOM_KEY, String(_sheetZoom)); } catch (e) {}
    applySheetZoom();
}
function sheetZoomStep(d) { setSheetZoom(effectiveSheetZoom() + d); }
function fitSheetZoom() {
    _sheetZoom = null;
    try { localStorage.removeItem(SHEET_ZOOM_KEY); } catch (e) {}
    applySheetZoom();
}
window.addEventListener('resize', () => { if (!_sheetZoom) applySheetZoom(); });
document.addEventListener('DOMContentLoaded', () => {
    const vp = document.getElementById('sheet-zoom-viewport');
    if (vp) vp.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); sheetZoomStep(e.deltaY < 0 ? 5 : -5); } }, { passive: false });
});

// ---------- แบนเนอร์หัว-ท้ายกระดาษ (แบบในรูปตัวอย่าง: ริบบิ้นน้ำเงิน-ทอง + หกเหลี่ยม) ----------
const BANNER_TOP_H = 118, BANNER_BOT_Y = 1030;
function hexA(hex, a) {
    let h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16) || 0;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function drawCoverImage(ctx, im, x, y, w, h, anchor, pos) {
    pos = pos || { s: 100, x: 0, y: 0 };
    const k = Math.max(w / im.width, h / im.height) * (pos.s / 100), dw = im.width * k, dh = im.height * k;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.drawImage(im, x + (w - dw) / 2 + pos.x, (anchor === 'bottom' ? y + h - dh : y) + pos.y, dw, dh);
    ctx.restore();
}
// ย่อ/ขยับกระดาษคำตอบทั้งชุดบนหน้ากระดาษ (เก็บใน sheetStyle.pos.content) · จำกัดไม่ให้จุดมาร์กหลุดขอบหน้า
function clampContentPos(p) {
    const M = sheetLayout.markers, h = M.size / 2 + 5;
    const xs = [M.tl.x, M.tr.x, M.bl.x, M.br.x], ys = [M.tl.y, M.tr.y, M.bl.y, M.br.y];
    const minX = Math.min(...xs) - h, maxX = Math.max(...xs) + h, minY = Math.min(...ys) - h, maxY = Math.max(...ys) + h;
    const s = Math.min(120, Math.max(50, Number(p.s) || 100)), k = s / 100;
    const x = Math.min(Math.max(Number(p.x) || 0, 2 - minX * k), SHEET_W - 2 - maxX * k);
    const y = Math.min(Math.max(Number(p.y) || 0, 2 - minY * k), SHEET_H - 2 - maxY * k);
    return { s, x: Math.round(x), y: Math.round(y) };
}
function getContentXf() {
    const c = clampContentPos(((sheetStyle().pos || {}).content) || {});
    return { s: c.s / 100, x: c.x, y: c.y };
}
// ตำแหน่ง/ขนาดของภาพที่อัปโหลด (bg = พื้นหลังเต็มหน้า, top/bottom = แบนเนอร์) เก็บใน sheetStyle.pos
function getArtPos(kind) {
    const p = ((sheetStyle().pos || {})[kind]) || {};
    return { fit: p.fit || 'cover', s: Number(p.s) || 100, x: Number(p.x) || 0, y: Number(p.y) || 0 };
}
function setArtPos(kind, patch) {
    const st = appState.sheetStyle || {};
    const pos = Object.assign({}, st.pos || {});
    pos[kind] = Object.assign(getArtPos(kind), patch);
    if (kind === 'content') Object.assign(pos[kind], clampContentPos(pos[kind]));
    appState.sheetStyle = Object.assign({}, st, { pos });
}
function bgImageRect(im, p) {
    const W = SHEET_W, H = SHEET_H;
    const base = p.fit === 'contain' ? Math.min(W / im.width, H / im.height)
        : (p.fit === 'top' || p.fit === 'bottom') ? W / im.width
        : Math.max(W / im.width, H / im.height);
    const k = base * (p.s / 100), dw = im.width * k, dh = im.height * k;
    const y = p.fit === 'top' ? 0 : p.fit === 'bottom' ? H - dh : (H - dh) / 2;
    return { x: (W - dw) / 2 + p.x, y: y + p.y, w: dw, h: dh };
}
function drawBannerBackground(ctx, st) {
    const W = SHEET_W, H = SHEET_H, C1 = st.c1 || '#1e3a8a', C2 = st.c2 || '#d4a017';
    // ภาพที่อัปโหลดถูกทำให้จางลงด้วยม่านขาว (ตามแถบ "ความเข้มลาย/รูป") เพื่อให้สแกนจุดมาร์กและวงกลมได้
    const veil = Math.min(0.8, Math.max(0.15, 1 - Math.min(0.9, (st.bgOpacity || 0.25) * 2.4)));
    // ริบบิ้นโค้ง 2 ชั้น (ไม่ลงต่ำกว่า y=24 เพื่อไม่ชนจุดมาร์ก)
    const ribbon = () => {
        ctx.fillStyle = C1; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, 12);
        ctx.bezierCurveTo(W * 0.75, 26, W * 0.3, -2, 0, 16); ctx.closePath(); ctx.fill();
        ctx.fillStyle = C2; ctx.beginPath(); ctx.moveTo(0, 16); ctx.bezierCurveTo(W * 0.3, -2, W * 0.75, 26, W, 12);
        ctx.lineTo(W, 18); ctx.bezierCurveTo(W * 0.75, 32, W * 0.3, 4, 0, 23); ctx.closePath(); ctx.fill();
    };
    const hexes = (cx, cy, rows, cols, r, alpha) => {
        ctx.save(); ctx.strokeStyle = hexA(C1, alpha); ctx.lineWidth = 1;
        for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
            const x = cx + j * r * 1.75 + (i % 2) * r * 0.87, y = cy + i * r * 1.5;
            ctx.beginPath();
            for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k + Math.PI / 6; const px = x + r * Math.cos(a), py = y + r * Math.sin(a); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
            ctx.closePath(); ctx.stroke();
        }
        ctx.restore();
    };
    // ----- บน -----
    if (SHEET_ART.top) {
        drawCoverImage(ctx, SHEET_ART.top, 0, 0, W, BANNER_TOP_H, 'top', getArtPos('top'));
        ctx.fillStyle = `rgba(255,255,255,${veil})`; ctx.fillRect(0, 0, W, BANNER_TOP_H);
        const g = ctx.createLinearGradient(0, BANNER_TOP_H - 16, 0, BANNER_TOP_H);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, st.tint || '#ffffff');
        ctx.fillStyle = g; ctx.fillRect(0, BANNER_TOP_H - 16, W, 16);
    } else {
        const g = ctx.createLinearGradient(0, 0, 0, BANNER_TOP_H);
        g.addColorStop(0, hexA(C1, 0.09)); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, BANNER_TOP_H);
        hexes(340, 44, 4, 5, 15, 0.16);
        ribbon();
        ctx.fillStyle = C2; ctx.fillRect(65, BANNER_TOP_H - 3, W - 130, 2);
        ctx.fillStyle = C1; ctx.fillRect(65, BANNER_TOP_H - 0.5, W - 130, 1);
    }
    // ----- ล่าง -----
    const BH = H - BANNER_BOT_Y;
    if (SHEET_ART.bottom) {
        drawCoverImage(ctx, SHEET_ART.bottom, 0, BANNER_BOT_Y, W, BH, 'bottom', getArtPos('bottom'));
        ctx.fillStyle = `rgba(255,255,255,${veil})`; ctx.fillRect(0, BANNER_BOT_Y, W, BH);
        const g = ctx.createLinearGradient(0, BANNER_BOT_Y, 0, BANNER_BOT_Y + 16);
        g.addColorStop(0, st.tint || '#ffffff'); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.fillRect(0, BANNER_BOT_Y, W, 16);
    } else {
        const g = ctx.createLinearGradient(0, H - 70, 0, H);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, hexA(C1, 0.09));
        ctx.fillStyle = g; ctx.fillRect(0, H - 70, W, 70);
        hexes(36, H - 118, 3, 3, 15, 0.16);
        ctx.save(); ctx.translate(0, H); ctx.scale(1, -1); ribbon(); ctx.restore();
    }
}

// ลายตกแต่งในตัว โทนน้ำเงิน-ทอง (มุมโค้ง + หกเหลี่ยม) วาดจาง ๆ หลังเนื้อหา
function drawPresetBackground(ctx, alpha, c1, c2) {
    const W = SHEET_W, H = SHEET_H, NAVY = c1 || '#1e3a8a', GOLD = c2 || '#d4a017';
    const corner = (tx, ty, sx, sy, sc) => {
        ctx.save(); ctx.translate(tx, ty); ctx.scale(sx * sc, sy * sc);
        ctx.fillStyle = GOLD; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(330, 0); ctx.bezierCurveTo(240, 44, 120, 92, 0, 70); ctx.closePath(); ctx.fill();
        ctx.fillStyle = NAVY; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(250, 0); ctx.bezierCurveTo(160, 36, 76, 64, 0, 42); ctx.closePath(); ctx.fill();
        ctx.restore();
    };
    const hexes = (cx, cy, rows, cols, r) => {
        ctx.strokeStyle = NAVY; ctx.lineWidth = 1.2;
        for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
            const x = cx + j * r * 1.75 + (i % 2) * r * 0.87, y = cy + i * r * 1.5;
            ctx.beginPath();
            for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k + Math.PI / 6; const px = x + r * Math.cos(a), py = y + r * Math.sin(a); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
            ctx.closePath(); ctx.stroke();
        }
    };
    ctx.save();
    ctx.globalAlpha = alpha;
    corner(0, 0, 1, 1, 1); corner(W, 0, -1, 1, 0.8); corner(0, H, 1, -1, 0.8); corner(W, H, -1, -1, 1);
    hexes(W - 215, 96, 3, 4, 17); hexes(40, H - 150, 3, 4, 17);
    ctx.restore();
}
function drawSheetBackground(ctx, st) {
    ctx.fillStyle = st.tint || '#ffffff';
    ctx.fillRect(0, 0, SHEET_W, SHEET_H);
    if (st.bg === 'banner') drawBannerBackground(ctx, st);
    else if (st.bg === 'preset') drawPresetBackground(ctx, Math.min(0.6, st.bgOpacity), st.c1, st.c2);
    else if (st.bg === 'image' && SHEET_ART.bg) {
        const im = SHEET_ART.bg, r = bgImageRect(im, getArtPos('bg'));
        ctx.save(); ctx.globalAlpha = Math.min(0.6, st.bgOpacity);
        ctx.drawImage(im, r.x, r.y, r.w, r.h);
        ctx.restore();
    }
}

let _autoIdTried = false;
function autoApplyIdFormat() {
    const L = sheetLayout.studentId;
    if (!L || L.fmtManual) return false;
    const { list: stu, filtered } = studentsInActiveSet();
    if (stu.length < (filtered ? 1 : 3)) return false;
    const sg = detectIdFormatFromStudents();
    if (!sg || sg.count / sg.total < 0.8 || sg.digits < 1 || sg.digits > 7) return false;
    if (sg.prefix === idFormat().prefix && sg.digits === idFormat().digits) return false;
    const probe = JSON.parse(JSON.stringify(sheetLayout));
    probe.studentId.prefix = sg.prefix; probe.studentId.digits = sg.digits; probe.studentId.fmtSet = true;
    const v = validateLayout(probe);
    if (!v.ok) return false;
    sheetLayout = v.layout;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {}
    saveToLocalStorage(false);
    showToast(`ตั้งรูปแบบรหัสบนกระดาษเป็น ${sg.prefix}${'#'.repeat(sg.digits)} ตามรายชื่อนักเรียนแล้ว (แก้ได้ที่แท็บกระดาษคำตอบ)`, 'info');
    return true;
}

function renderIdFormatCard() {
    const card = document.getElementById('id-format-card');
    if (!card) return;
    if (autoApplyIdFormat() && typeof renderAnswerSheetCanvas === 'function') renderAnswerSheetCanvas();
    const f = idFormat();
    card.classList.toggle('hidden', !f);
    if (!f) return;
    const pi = document.getElementById('id-format-prefix'), ds = document.getElementById('id-format-digits');
    if (pi && document.activeElement !== pi) pi.value = f.prefix;
    if (ds) ds.value = String(f.digits);
    document.getElementById('id-format-preview').textContent = f.prefix + '#'.repeat(f.digits);
    const { list: stu, filtered } = studentsInActiveSet();
    const bad = stu.filter(s => idDigitString(s.id) === null);
    const note = document.getElementById('id-format-note');
    let html = `นักเรียนฝนรหัส = ตัวนำหน้าที่พิมพ์ไว้ + ตัวเลข ${f.digits} หลักในตาราง`;
    if (stu.length) {
        const scopeLabel = filtered ? `ของชุด "${escHtml(appState.examName)}" ` : '';
        if (!bad.length) html += ` · รหัสนักเรียน${scopeLabel}ทั้ง ${stu.length} คนตรงรูปแบบ`;
        else {
            const sg = detectIdFormatFromStudents();
            html += ` · <b class="text-amber-700">${bad.length}/${stu.length} คน${scopeLabel}รหัสไม่ตรงรูปแบบ</b> (เช่น ${escHtml(bad[0].id)})`;
            if (sg && (sg.prefix !== f.prefix || sg.digits !== f.digits)) html += ` · รายชื่อ${scopeLabel}ส่วนใหญ่เป็น <b>${escHtml(sg.prefix)}${'#'.repeat(sg.digits)}</b> (${sg.count} คน) กด "ตรวจจากรายชื่อนักเรียน"`;
        }
    }
    note.innerHTML = html + '<br>เปลี่ยนรูปแบบแล้วต้องพิมพ์กระดาษใหม่ กระดาษที่พิมพ์ไว้เดิมใช้กับรูปแบบใหม่ไม่ได้';
}

function applyIdFormat() {
    if (!sheetLayout.studentId) { showToast('รูปแบบกระดาษนี้ไม่มีตารางฝนรหัส', 'warning'); return; }
    const prefix = (document.getElementById('id-format-prefix').value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
    const digits = Number(document.getElementById('id-format-digits').value);
    const probe = JSON.parse(JSON.stringify(sheetLayout));
    probe.studentId.prefix = prefix; probe.studentId.digits = digits; probe.studentId.fmtSet = true; probe.studentId.fmtManual = true;
    const v = validateLayout(probe);
    if (!v.ok) { showToast(v.errors[0], 'error'); return; }
    const err = applyLayout(v.layout, true);
    if (err) { showToast(err, 'error'); return; }
    logEvent('ตั้งรูปแบบรหัสนักเรียน', `${prefix || '(ไม่มีตัวนำหน้า)'} + ตัวเลข ${digits} หลัก`);
    saveToLocalStorage(false);
    showToast(`ตั้งรูปแบบรหัสเป็น ${prefix}${'#'.repeat(digits)} แล้ว`, 'success');
}

function suggestIdFormat() {
    const sg = detectIdFormatFromStudents();
    if (!sg) { showToast('ไม่พบรูปแบบรหัสที่ลงท้ายด้วยตัวเลขในรายชื่อนักเรียน', 'warning'); return; }
    document.getElementById('id-format-prefix').value = sg.prefix;
    document.getElementById('id-format-digits').value = String(Math.min(7, sg.digits));
    const scope = sg.filtered ? `ของชุด "${appState.examName}" ` : '';
    showToast(`รายชื่อ${scope}ส่วนใหญ่ (${sg.count}/${sg.total} คน) เป็น ${sg.prefix}${'#'.repeat(sg.digits)} กด "ใช้รูปแบบนี้" เพื่อยืนยัน`, 'info');
}

function applyLayout(layout, quiet) {
    const need = getTotalQuestions();
    if (need > Math.min(100, layout.columnX.length * layout.questionsPerColumn)) {
        return `ชุดข้อสอบมี ${need} ข้อ แต่รูปแบบนี้รองรับได้ ${layout.columnX.length * layout.questionsPerColumn} ข้อ`;
    }
    sheetLayout = layout;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {}
    // answer keys that point to a choice that no longer exists -> back to first choice (and tell the user)
    let fixed = 0;
    for (let q = 1; q <= need; q++) {
        if (appState.answerKeys[q] !== undefined && appState.answerKeys[q] >= layout.choices) { appState.answerKeys[q] = 0; fixed++; }
    }
    saveToLocalStorage(false);
    renderAll();
    renderLayoutInfo();
    if (fixed && !quiet) showToast(`เฉลย ${fixed} ข้อเป็นตัวเลือกที่ไม่มีในรูปแบบใหม่ ถูกปรับเป็นข้อแรก กรุณาตรวจเฉลยอีกครั้ง`, 'warning');
    return null;
}

async function handleLayoutFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        let obj;
        try { obj = JSON.parse(text); } catch (e) { showToast('ไฟล์ไม่ใช่ JSON ที่ถูกต้อง: ' + e.message, 'error'); return; }
        const v = validateLayout(obj);
        if (!v.ok) { showToast('ไฟล์รูปแบบไม่ถูกต้อง: ' + v.errors.slice(0, 3).join(' / '), 'error'); return; }
        const err = applyLayout(v.layout, false);
        if (err) { showToast(err, 'error'); return; }
        showToast(`ใช้รูปแบบ "${v.layout.name}" แล้ว กรุณาพิมพ์กระดาษคำตอบใหม่`, 'success');
    } catch (e) {
        console.error(e);
        showToast('อ่านไฟล์ไม่สำเร็จ: ' + (e.message || e), 'error');
    }
}

function downloadLayoutFile() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(sheetLayout, null, 2)], { type: 'application/json' }));
    a.download = 'omr-layout.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function resetLayout() {
    const err = applyLayout(JSON.parse(JSON.stringify(DEFAULT_LAYOUT)), false);
    if (err) { showToast(err, 'error'); return; }
    showToast('กลับไปใช้รูปแบบมาตรฐานแล้ว', 'info');
}

(function loadSavedLayout() {
    try {
        const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
        if (saved) { const v = validateLayout(saved); if (v.ok) sheetLayout = v.layout; }
    } catch (e) {}
})();



// =========================================================================
// รหัสนักเรียน/ผู้สมัคร: A-Z 0-9 - ยาวได้ถึง 24 ตัว + อ่านจากมุมกระดาษ (OCR)
// =========================================================================
function normalizeStudentId(v) {
    let t = _digits(v).toUpperCase().replace(/[–—−‐]/g, '-').replace(/[^A-Z0-9-]/g, '');
    t = t.replace(/-+/g, '-').replace(/^-|-$/g, '');
    return t.slice(0, 24);
}
function isValidStudentId(id) {
    return typeof id === 'string' && id.length >= 1 && id.length <= 24 && /^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(id);
}
function liveStudentId(v) {   // while typing: keep a trailing "-" so it can be typed
    return _digits(v).toUpperCase().replace(/[–—−‐]/g, '-').replace(/[^A-Z0-9\-?]/g, '').replace(/-{2,}/g, '-').slice(0, 24);
}

function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = src; sc.onload = resolve;
        sc.onerror = () => reject(new Error('โหลดตัวอ่านข้อความไม่ได้ (ต้องมีอินเทอร์เน็ต)'));
        document.head.appendChild(sc);
    });
}
let _ocrWorker = null, _ocrToken = 0;
async function getOcrWorker() {
    if (_ocrWorker) return _ocrWorker;
    if (!window.Tesseract) await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/tesseract.min.js');
    const w = await Tesseract.createWorker('eng');
    await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-', tessedit_pageseg_mode: '6' });
    _ocrWorker = w;
    return w;
}

// crop + enlarge + binarize the ID area of the rectified sheet (black text on white)
function cropIdRegion(reg) {
    const W = window._idWarp;
    if (W && W.h && W.src.width) return cropIdFromPhoto(reg, W);
    const src = window._lastRect;
    const sc = Math.max(1, Math.min(5, 90 / reg.h));
    const c = document.createElement('canvas');
    c.width = Math.round(reg.w * sc); c.height = Math.round(reg.h * sc);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, reg.x, reg.y, reg.w, reg.h, 0, 0, c.width, c.height);
    return c;
}
// sample the ID box straight from the photo (much sharper than the 794px rectified sheet)
function cropIdFromPhoto(reg, W) {
    if (!W.src.getContext) {   // ภาพที่โหลดมาเป็น <img> ต้องวาดลง canvas ก่อนจึงอ่านพิกเซลได้
        const cv = document.createElement('canvas');
        cv.width = W.src.naturalWidth || W.src.width; cv.height = W.src.naturalHeight || W.src.height;
        cv.getContext('2d').drawImage(W.src, 0, 0);
        W.src = cv;
    }
    const sc = 5, h = W.h, sw = W.src.width, sh = W.src.height;
    const c = document.createElement('canvas');
    c.width = Math.round(reg.w * sc); c.height = Math.round(reg.h * sc);
    const g = c.getContext('2d');
    const out = g.createImageData(c.width, c.height);
    const sd = W.src.getContext('2d').getImageData(0, 0, sw, sh).data;
    for (let v = 0, o = 0; v < c.height; v++) {
        for (let u = 0; u < c.width; u++, o += 4) {
            const x = reg.x + u / sc, y = reg.y + v / sc;
            const d = h[6] * x + h[7] * y + 1;
            const px = (h[0] * x + h[1] * y + h[2]) / d / W.k;
            const py = (h[3] * x + h[4] * y + h[5]) / d / W.k;
            out.data[o + 3] = 255;
            if (px < 0 || py < 0 || px >= sw - 1 || py >= sh - 1) { out.data[o] = out.data[o + 1] = out.data[o + 2] = 255; continue; }
            const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, i = (y0 * sw + x0) * 4, n = i + sw * 4;
            for (let k = 0; k < 3; k++) {
                out.data[o + k] = sd[i + k] * (1 - fx) * (1 - fy) + sd[i + 4 + k] * fx * (1 - fy) + sd[n + k] * (1 - fx) * fy + sd[n + 4 + k] * fx * fy;
            }
        }
    }
    g.putImageData(out, 0, 0);
    return c;
}
function binarizeForOcr(c) {
    const g = c.getContext('2d');
    const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
    const gray = new Uint8Array(c.width * c.height);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) gray[j] = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
    const paper = estimatePaperLevel(gray, c.width, c.height, 0, 0, c.width - 1, c.height - 1);
    const thr = paper * 0.62;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const v = gray[j] < thr ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(im, 0, 0);
    return c;
}
function pickIdToken(raw) {
    const toks = String(raw || '').split(/\s+/).map(normalizeStudentId).filter(t => t.length >= 3 && /\d/.test(t) && isValidStudentId(t));
    if (!toks.length) return '';
    toks.sort((a, b) => (b.replace(/\D/g, '').length - a.replace(/\D/g, '').length) || (b.length - a.length));
    return toks[0];
}

async function readIdFromRegion() {
    const wrap = document.getElementById('scanned-id-crop-wrap');
    const reg = sheetLayout.studentIdRegion;
    if (!wrap) return;
    if (!reg || !window._lastRect) { wrap.classList.add('hidden'); return; }
    const token = ++_ocrToken;
    const view = document.getElementById('scanned-id-crop');
    const note = document.getElementById('scanned-id-ocr-note');
    const raw = cropIdRegion(reg);
    view.width = raw.width; view.height = raw.height;
    view.getContext('2d').drawImage(raw, 0, 0);
    wrap.classList.remove('hidden');
    note.textContent = '· กำลังอ่านด้วย OCR...';
    try {
        const worker = await getOcrWorker();
        const res = await worker.recognize(binarizeForOcr(cropIdRegion(reg)));
        if (token !== _ocrToken) return;
        // prefer a token that exactly matches a registered student
        const known = String(res.data.text || '').split(/\s+/).map(normalizeStudentId).find(t => t.length >= 3 && findStudentById(t));
        const id = known || pickIdToken(res.data.text);
        const input = document.getElementById('scanned-student-id');
        if (id) {
            if (!window._idEditedByUser && (input.value === '' || /\?/.test(input.value))) {
                input.value = id;
                updateScannedStudentMatch(id);
            }
            note.textContent = `· OCR อ่านได้ "${id}" (ตรวจเทียบกับภาพ)`;
        } else {
            note.textContent = '· OCR อ่านไม่ได้ พิมพ์รหัสจากภาพนี้แทน';
        }
    } catch (e) {
        if (token === _ocrToken) note.textContent = '· ใช้ OCR ไม่ได้ (' + (e.message || e) + ') พิมพ์รหัสจากภาพนี้แทน';
    }
}

// ---------- ตัวกำหนดพื้นที่อ่านรหัส (ลากกรอบบนภาพกระดาษ) ----------
let _regDraft = null, _regDrag = null;
function drawIdRegionPicker() {
    const cv = document.getElementById('idregion-canvas');
    const g = cv.getContext('2d');
    g.drawImage(window._lastRect, 0, 0);
    const r = _regDraft;
    if (r) {
        g.fillStyle = 'rgba(79,70,229,0.15)'; g.fillRect(r.x, r.y, r.w, r.h);
        g.strokeStyle = '#4f46e5'; g.lineWidth = 2; g.setLineDash([6, 4]); g.strokeRect(r.x, r.y, r.w, r.h); g.setLineDash([]);
    }
}
function openIdRegionPicker() {
    if (!window._lastRect) { showToast('สแกนหรืออัปโหลดภาพกระดาษคำตอบก่อน แล้วจึงกำหนดพื้นที่ได้', 'warning'); return; }
    const cv = document.getElementById('idregion-canvas');
    cv.width = SHEET_W; cv.height = SHEET_H;
    _regDraft = sheetLayout.studentIdRegion ? Object.assign({}, sheetLayout.studentIdRegion) : null;
    const m = document.getElementById('idregion-modal');
    m.classList.remove('hidden'); m.classList.add('flex');
    drawIdRegionPicker();
    if (!cv._bound) {
        cv._bound = true;
        const pt = e => { const b = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(SHEET_W, (e.clientX - b.left) * SHEET_W / b.width)), y: Math.max(0, Math.min(SHEET_H, (e.clientY - b.top) * SHEET_H / b.height)) }; };
        cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); _regDrag = pt(e); _regDraft = { x: _regDrag.x, y: _regDrag.y, w: 0, h: 0 }; drawIdRegionPicker(); });
        cv.addEventListener('pointermove', e => {
            if (!_regDrag) return;
            const p = pt(e);
            _regDraft = { x: Math.min(_regDrag.x, p.x), y: Math.min(_regDrag.y, p.y), w: Math.abs(p.x - _regDrag.x), h: Math.abs(p.y - _regDrag.y) };
            drawIdRegionPicker();
        });
        const end = () => { _regDrag = null; };
        cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    }
}
function closeIdRegionPicker() {
    const m = document.getElementById('idregion-modal');
    m.classList.add('hidden'); m.classList.remove('flex');
}
function setIdRegion(reg) {
    const probe = JSON.parse(JSON.stringify(sheetLayout));
    probe.studentIdRegion = reg;
    const v = validateLayout(probe);
    if (!v.ok) { showToast('พื้นที่ไม่ถูกต้อง: ' + v.errors[0], 'error'); return false; }
    sheetLayout = v.layout;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {}
    saveToLocalStorage(false);
    renderLayoutInfo();
    return true;
}
function confirmIdRegion() {
    const r = _regDraft;
    if (!r || r.w < 30 || r.h < 10) { showToast('ลากกรอบให้ใหญ่ขึ้นอีกนิด (กว้างอย่างน้อย 30 สูง 10)', 'warning'); return; }
    if (!setIdRegion({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })) return;
    closeIdRegionPicker();
    window._idEditedByUser = false;
    readIdFromRegion();
    showToast('บันทึกพื้นที่อ่านรหัสแล้ว', 'success');
}
function clearIdRegion() {
    setIdRegion(null);
    closeIdRegionPicker();
    document.getElementById('scanned-id-crop-wrap')?.classList.add('hidden');
    showToast('ปิดการอ่านรหัสจากมุมกระดาษแล้ว', 'info');
}


        // หน้าแรกคือหน้าตรวจข้อสอบ ส่วนจัดการอยู่ที่ #settings
        function applyScanPage() {
            // ลิงก์เก่า index.html#settings -> หน้าตั้งค่า
            if (PAGE === 'scanner' && location.hash === '#settings') { location.replace(PAGE_URL.setup); return; }
            document.body.classList.toggle('scan-page', PAGE === 'scanner');
            switchTab(PAGE);
            window.scrollTo(0, 0);
        }

        window.onload = function() {
            loadFromLocalStorage();
            ensureAnswerKeysPopulated();
            ensureSets();
            renderAll();
            lucide.createIcons();
            cloudInit();
            renderLayoutInfo();
            applyScanPage();
        };

        function loadFromLocalStorage() {
            try {
                const saved = localStorage.getItem(STORAGE_KEY);
                if (saved) {
                    const parsed = JSON.parse(saved);
                    appState = { ...appState, ...parsed };
                    if (!Array.isArray(appState.students)) {
                        appState.students = [];
                    }
                } else {
                    // Generate initial sample answer keys
                    for (let i = 1; i <= 30; i++) {
                        appState.answerKeys[i] = (i * 7 + 3) % ((typeof sheetLayout !== 'undefined' && sheetLayout.choices) || 4);
                    }
                }
            } catch (e) {
                console.error("Failed to load state:", e);
            }
        }

        function saveToLocalStorage(showNotification = false) {
            try {
                if (appState.sets) storeActiveSet();
                localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
                if (!window._cloudPulling) scheduleCloudSync();
                if (showNotification) {
                    showToast('บันทึกการตั้งค่าชุดข้อสอบและเฉลยเรียบร้อยแล้ว', 'success');
                }
            } catch (e) {
                console.error("Failed to save state:", e);
            }
        }

        function getChoiceLabels() {
            const all = appState.choiceType === 'กขคง' ? ['ก', 'ข', 'ค', 'ง', 'จ']
                : appState.choiceType === '1234' ? ['1', '2', '3', '4', '5']
                : ['A', 'B', 'C', 'D', 'E'];
            if (typeof sheetLayout !== 'undefined' && sheetLayout.choiceLabels) return sheetLayout.choiceLabels.slice(0, sheetLayout.choices);
            return all.slice(0, (typeof sheetLayout !== 'undefined' && sheetLayout.choices) || 4);
        }

        function getTotalQuestions() {
            if (!appState.subjects || appState.subjects.length === 0) return 0;
            return Math.max(...appState.subjects.map(s => Number(s.end) || 0));
        }

        function getTotalMaxScore() {
            let total = 0;
            appState.subjects.forEach(sub => {
                const count = Math.max(0, (Number(sub.end) - Number(sub.start) + 1));
                total += count * (Number(sub.pointsPerQ) || 0);
            });
            return Number(total.toFixed(2));
        }

        function ensureAnswerKeysPopulated() {
            const totalQ = getTotalQuestions();
            for (let i = 1; i <= totalQ; i++) {
                if (appState.answerKeys[i] === undefined) {
                    appState.answerKeys[i] = 0;
                }
            }
        }

        // =========================================================================
        // 3. TAB NAVIGATION & UI HELPERS
        // =========================================================================
        function switchTab(tabId) {
            if (tabId !== PAGE) {
                // ไปอีกหน้า (แต่ละหน้าเป็นไฟล์แยก)
                const url = PAGE_URL[tabId];
                if (url) location.href = url;
                return;
            }
            stopResultsAutoRefresh();
            const sec = _realGetById(`tab-${tabId}`);
            if (sec) sec.classList.remove('hidden');
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.classList.remove('border-indigo-600', 'text-indigo-600');
                btn.classList.add('border-transparent', 'text-slate-500');
            });
            const activeBtn = _realGetById(`tab-btn-${tabId}`);
            if (activeBtn) {
                activeBtn.classList.remove('border-transparent', 'text-slate-500');
                activeBtn.classList.add('border-indigo-600', 'text-indigo-600');
            }

            if (tabId === 'sheet') {
                populateStudentDropdowns();
                renderAnswerSheetCanvas();
            } else if (tabId === 'students') {
                renderStudentsTable();
            } else if (tabId === 'scanner') {
                populateStudentDropdowns();
            } else if (tabId === 'results') {
                populateResultsRoomFilter();
                renderResultsTable();
                startResultsAutoRefresh();
                refreshResultsNow(false);
            }
            if (tabId === 'sheet' && typeof applySheetZoom === 'function') applySheetZoom();
            if (window.lucide) lucide.createIcons();
        }

        function showToast(message, type = 'info') {
            const container = document.getElementById('toast-container');
            const toast = document.createElement('div');
            
            const colors = {
                success: 'bg-emerald-600 text-white',
                error: 'bg-rose-600 text-white',
                warning: 'bg-amber-500 text-white',
                info: 'bg-slate-800 text-white'
            };

            toast.className = `${colors[type] || colors.info} px-4 py-3 rounded-xl shadow-lg text-sm font-medium flex items-center gap-2.5 transform transition-all duration-300 translate-y-2 opacity-0 pointer-events-auto`;
            { const _sp = document.createElement('span'); _sp.textContent = message; toast.appendChild(_sp); }
            
            container.appendChild(toast);
            requestAnimationFrame(() => {
                toast.classList.remove('translate-y-2', 'opacity-0');
            });

            setTimeout(() => {
                toast.classList.add('opacity-0', 'translate-y-2');
                setTimeout(() => toast.remove(), 300);
            }, 3000);
        }

        // ---------- หลายชุดข้อสอบ / กระดาษคำตอบ ----------
        const copyOf = v => JSON.parse(JSON.stringify(v));
        function snapshotSet(id) {
            return copyOf({ id, examName: appState.examName, choiceType: appState.choiceType,
                subjects: appState.subjects, answerKeys: appState.answerKeys, layout: sheetLayout });
        }
        function ensureSets() {
            appState.resultSet = appState.resultSet || {};
            if (!Array.isArray(appState.sets) || !appState.sets.length) {
                appState.activeSetId = 'set_' + Date.now();
                appState.sets = [snapshotSet(appState.activeSetId)];
            }
        }
        function setResults() {
            if (!appState.sets) return appState.results;
            return appState.results.filter(r => (r.setId || appState.resultSet[r.id] || appState.sets[0].id) === appState.activeSetId);
        }
        function storeActiveSet() {
            const i = appState.sets.findIndex(x => x.id === appState.activeSetId);
            if (i < 0) return;
            const old = appState.sets[i], now = snapshotSet(appState.activeSetId);
            const body = x => JSON.stringify([x.examName, x.choiceType, x.subjects, x.answerKeys, x.layout]);
            now.updated = (!window._cloudPulling && body(old) !== body(now)) ? Date.now() : old.updated;
            appState.sets[i] = now;
        }
        function loadSet(set) {
            _autoIdTried = false;
            const d = copyOf(set);
            appState.activeSetId = d.id;
            if (studentCard && studentCard !== '__none__') studentCard = d.id;
            appState.examName = d.examName;
            appState.choiceType = d.choiceType;
            appState.subjects = d.subjects;
            appState.answerKeys = d.answerKeys;
            sheetLayout = d.layout;
            try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(sheetLayout)); } catch (e) {}
            // ล้างภาพที่สแกนค้าง กันบันทึกคะแนนผิดชุด
            currentScanData = null; lastScannedImageObj = null; window._lastRect = null; window._idWarp = null;
            document.getElementById('btn-save-scan').disabled = true;
            document.getElementById('scanner-result-canvas').classList.add('hidden');
            document.getElementById('scanner-placeholder').classList.remove('hidden');
            document.getElementById('scan-status-badge').textContent = 'รอการสแกนภาพ';
            ensureAnswerKeysPopulated();
            saveToLocalStorage(false);
            renderAll();
            renderLayoutInfo();
        }
        function switchSet(id) {
            storeActiveSet();
            const set = appState.sets.find(x => x.id === id);
            if (set) loadSet(set);
        }
        function addSet(duplicate) {
            storeActiveSet();
            const set = snapshotSet('set_' + Date.now());
            set.examName = duplicate ? appState.examName + ' (สำเนา)' : 'ชุดที่ ' + (appState.sets.length + 1);
            if (!duplicate) set.answerKeys = {};
            set.updated = Date.now();
            if (set.layout.studentId) { delete set.layout.studentId.fmtSet; delete set.layout.studentId.fmtManual; }
            appState.sets.push(set);
            loadSet(set);
            showToast(`สร้าง "${set.examName}" แล้ว ตั้งชื่อและเฉลยได้ในแท็บตั้งค่า`, 'success');
        }
        function deleteSet() {
            if (appState.sets.length < 2) { showToast('ต้องมีอย่างน้อย 1 ชุด', 'warning'); return; }
            if (setResults().length) { showToast('ชุดนี้มีผลตรวจอยู่ ให้ส่งออกและล้างผลตรวจก่อนลบชุด', 'warning'); return; }
            if (!confirm(`ลบชุด "${appState.examName}" ใช่หรือไม่?`)) return;
            (appState.deletedSets = appState.deletedSets || []).push(appState.activeSetId);
            appState.students.forEach(x => removeFromSet(x, appState.activeSetId));
            appState.sets = appState.sets.filter(x => x.id !== appState.activeSetId);
            loadSet(appState.sets[0]);
        }
        // คืนชื่อชุดข้อสอบจาก setId
        function getSetNameById(setId) {
            if (!setId) return '';
            const s = (appState.sets || []).find(x => x.id === setId);
            return s ? (s.id === appState.activeSetId ? appState.examName : s.examName) : setId;
        }

        // หา setId จากข้อความ (รับได้ทั้ง id ตรงๆ หรือชื่อชุดข้อสอบ)
        function resolveSetIdFromText(text) {
            const t = String(text || '').trim();
            if (!t) return '';
            const sets = appState.sets || [];
            const byId = sets.find(x => x.id === t);
            if (byId) return byId.id;
            const byName = sets.find(x => String(x.id === appState.activeSetId ? appState.examName : x.examName).trim() === t);
            return byName ? byName.id : '';
        }

        // อัปเดตตัวเลือกใน dropdown ชุดข้อสอบของหน้านักเรียน
        function getFormSets() {
            return Array.from(document.querySelectorAll('#input-student-set input:checked')).map(c => c.value);
        }
        function setFormSets(ids) {
            document.querySelectorAll('#input-student-set input').forEach(c => { c.checked = ids.includes(c.value); });
        }

        // ชุดข้อสอบที่เลือกไว้สำหรับการนำเข้าหลายคน (ทั้งวางข้อความและอัปโหลดไฟล์)
        function getBulkSets() {
            return Array.from(document.querySelectorAll('#bulk-student-sets input:checked')).map(c => c.value);
        }
        function renderSetChecks(box, checked) {
            if (!box) return;
            box.innerHTML = '';
            (appState.sets || []).forEach(x => {
                const label = document.createElement('label');
                label.className = 'flex items-center gap-2';
                label.innerHTML = `<input type="checkbox" value="${escHtml(x.id)}" ${checked.includes(x.id) ? 'checked' : ''}><span>${escHtml(getSetNameById(x.id) || 'ไม่ระบุชื่อ')}</span>`;
                box.appendChild(label);
            });
        }

        function populateStudentSetSelects() {
            const sets = appState.sets || [];
            const formSel = document.getElementById('input-student-set');
            const filterSel = document.getElementById('filter-student-set');

            renderSetChecks(formSel, getFormSets());
            renderSetChecks(document.getElementById('bulk-student-sets'), getBulkSets());

            if (filterSel) {
                const prev = filterSel.value;
                filterSel.innerHTML = '<option value="">-</option><option value="__none__">ยังไม่จัดชุด</option>';
                sets.forEach(s => {
                    const label = (s.id === appState.activeSetId ? appState.examName : s.examName) || 'ไม่ระบุชื่อ';
                    filterSel.add(new Option(label, s.id));
                });
                if (prev === '__none__' || sets.some(s => s.id === prev)) filterSel.value = prev;
            }
        }

        function updateStudentSetInline(studentId, setId, remove) {
            const stu = findStudentById(studentId);
            if (!stu || !setId) return;
            (remove ? removeFromSet : addToSet)(stu, setId);
            saveToLocalStorage(false);
            renderStudentsTable();
            populateStudentDropdowns();
            showToast(`อัปเดตชุดข้อสอบของ ${stu.name} แล้ว`, 'success');
        }

        function renderSetBar() {
            const sel = document.getElementById('set-select');
            if (!sel || !appState.sets) return;
            sel.innerHTML = '';
            appState.sets.forEach(x => sel.add(new Option((x.id === appState.activeSetId ? appState.examName : x.examName) || 'ไม่ระบุชื่อ', x.id)));
            sel.value = appState.activeSetId;
            populateStudentSetSelects();
        }

        function renderAll() {
            if (_hasEl('input-exam-name')) document.getElementById('input-exam-name').value = appState.examName;
            if (_hasEl('select-choice-label')) document.getElementById('select-choice-label').value = appState.choiceType;
            updateHeaderSummaries();
            if (_hasEl('subjects-list')) renderSubjectsList();
            if (_hasEl('answer-key-container')) renderAnswerKeyGrid();
            if (_hasEl('students-table-body')) renderStudentsTable();
            if (_hasEl('sheet-student-selector') || _hasEl('scanned-student-quick-pick') || _hasEl('input-student-set')) populateStudentDropdowns();
            if (_hasEl('filter-results-room')) populateResultsRoomFilter();
            if (_hasEl('results-table-body')) renderResultsTable();
            if (_hasEl('answer-sheet-canvas')) renderAnswerSheetCanvas();
            if (_hasEl('id-format-card')) renderIdFormatCard();
            if (_hasEl('ss-title')) renderSheetStyleCard();
        }

        function updateHeaderSummaries() {
            const totalQ = getTotalQuestions();
            const totalScore = getTotalMaxScore();

            renderSetBar();
            document.getElementById('header-exam-name').textContent = appState.examName || 'ไม่ระบุชื่อการสอบ';
            document.getElementById('header-total-q').textContent = totalQ;
            document.getElementById('header-total-score').textContent = totalScore;

            document.getElementById('summary-q-count').textContent = totalQ;
            document.getElementById('summary-score-count').textContent = totalScore;
            document.getElementById('sheet-info-q').textContent = totalQ;
            document.getElementById('scanned-max-score').textContent = totalScore;
            document.getElementById('results-exam-title').textContent = appState.examName;
            document.getElementById('badge-students-count').textContent = appState.students.length;
            document.getElementById('badge-results-count').textContent = setResults().length;
        }

        // =========================================================================
        // 4. TAB 1: EXAM & SUBJECTS CONFIGURATION
        // =========================================================================
        function updateExamMeta() {
            appState.examName = document.getElementById('input-exam-name').value;
            updateHeaderSummaries();
            saveToLocalStorage(false);
        }

        function updateChoiceLabel() {
            appState.choiceType = document.getElementById('select-choice-label').value;
            renderAnswerKeyGrid();
            saveToLocalStorage(false);
        }

        function addSubject() {
            const lastEnd = getTotalQuestions();
            if (lastEnd >= 100) {
                showToast('รองรับจำนวนข้อสูงสุด 100 ข้อต่อชุดครับ', 'warning');
                return;
            }
            const newStart = lastEnd + 1;
            const newEnd = Math.min(100, lastEnd + 10);
            appState.subjects.push({
                id: 'sub_' + Date.now(),
                name: `วิชาที่ ${appState.subjects.length + 1}`,
                start: newStart,
                end: newEnd,
                pointsPerQ: 1
            });
            ensureAnswerKeysPopulated();
            renderSubjectsList();
            renderAnswerKeyGrid();
            updateHeaderSummaries();
            saveToLocalStorage(false);
        }

        function removeSubject(id) {
            if (appState.subjects.length <= 1) {
                showToast('ต้องมีรายวิชาอย่างน้อย 1 วิชาครับ', 'warning');
                return;
            }
            appState.subjects = appState.subjects.filter(s => s.id !== id);
            renderSubjectsList();
            renderAnswerKeyGrid();
            updateHeaderSummaries();
            saveToLocalStorage(false);
        }

        function updateSubjectField(id, field, value) {
            const sub = appState.subjects.find(s => s.id === id);
            if (!sub) return;

            if (field === 'name') {
                sub.name = value;
            } else {
                let num = parseFloat(value);
                if (isNaN(num)) num = 0;
                if (field === 'start' || field === 'end') {
                    num = Math.max(1, Math.min(100, Math.floor(num)));
                }
                sub[field] = num;
            }

            ensureAnswerKeysPopulated();
            validateSubjects();
            renderAnswerKeyGrid();
            updateHeaderSummaries();
            saveToLocalStorage(false);
            
            // Update individual subject subtotal text without re-rendering input focus
            const count = Math.max(0, sub.end - sub.start + 1);
            const subTotal = Number((count * sub.pointsPerQ).toFixed(2));
            const badge = document.getElementById(`sub-badge-${id}`);
            if (badge) {
                badge.textContent = `${count} ข้อ (${subTotal} คะแนน)`;
            }
        }

        function validateSubjects() {
            const msgBox = document.getElementById('subject-validation-msg');
            const msgText = document.getElementById('subject-validation-text');
            let warnings = [];

            // Check overlap or invalid range
            const usedQuestions = new Set();
            appState.subjects.forEach(sub => {
                if (sub.start > sub.end) {
                    warnings.push(`วิชา "${sub.name}" ข้อเริ่มต้นมากกว่าข้อสิ้นสุด`);
                }
                for (let q = sub.start; q <= sub.end; q++) {
                    if (usedQuestions.has(q)) {
                        warnings.push(`ข้อที่ ${q} ถูกกำหนดซ้ำในหลายวิชา`);
                        break;
                    }
                    usedQuestions.add(q);
                }
            });

            if (warnings.length > 0) {
                msgText.textContent = warnings[0];
                msgBox.classList.remove('hidden');
            } else {
                msgBox.classList.add('hidden');
            }
        }

        function renderSubjectsList() {
            const container = document.getElementById('subjects-list');
            container.innerHTML = '';

            appState.subjects.forEach((sub, idx) => {
                const count = Math.max(0, sub.end - sub.start + 1);
                const subTotal = Number((count * sub.pointsPerQ).toFixed(2));

                const card = document.createElement('div');
                card.className = 'bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5 transition-all hover:border-indigo-300';
                card.innerHTML = `
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2 flex-1">
                            <span class="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">${idx + 1}</span>
                            <input type="text" value="${escHtml(sub.name)}" oninput="updateSubjectField('${sub.id}', 'name', this.value)"
                                placeholder="ชื่อวิชา" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                        </div>
                        <button onclick="removeSubject('${sub.id}')" title="ลบวิชานี้" class="text-slate-400 hover:text-rose-600 p-1 rounded-lg transition-colors">
                            <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                    </div>
                    <div class="grid grid-cols-3 gap-2 text-xs">
                        <div>
                            <label class="text-slate-500 block mb-0.5">ข้อเริ่มต้น</label>
                            <input type="number" min="1" max="100" value="${sub.start}" onchange="updateSubjectField('${sub.id}', 'start', this.value)"
                                class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-medium">
                        </div>
                        <div>
                            <label class="text-slate-500 block mb-0.5">ข้อสิ้นสุด</label>
                            <input type="number" min="1" max="100" value="${sub.end}" onchange="updateSubjectField('${sub.id}', 'end', this.value)"
                                class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-medium">
                        </div>
                        <div>
                            <label class="text-slate-500 block mb-0.5">คะแนน/ข้อ</label>
                            <input type="number" min="0.25" step="0.25" value="${sub.pointsPerQ}" onchange="updateSubjectField('${sub.id}', 'pointsPerQ', this.value)"
                                class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-medium text-emerald-700">
                        </div>
                    </div>
                    <div class="flex justify-between items-center text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                        <span>ช่วงข้อ: ${sub.start} - ${sub.end}</span>
                        <span id="sub-badge-${sub.id}" class="font-semibold text-indigo-600">${count} ข้อ (${subTotal} คะแนน)</span>
                    </div>
                `;
                container.appendChild(card);
            });

            validateSubjects();
            lucide.createIcons();
            updateKeyFingerprint();
        }

        let _keyLogT = 0;
        function setAnswerKey(qNum, choiceIdx) {
            appState.answerKeys[qNum] = choiceIdx;
            if (Date.now() - _keyLogT > 30000) logEvent('แก้เฉลย', `ชุด "${appState.examName}" (เริ่มที่ข้อ ${qNum}, รหัสก่อนแก้ ${keyFingerprint()})`);
            _keyLogT = Date.now();
            renderAnswerKeyGrid();
            saveToLocalStorage(false);
        }

        function randomizeAnswerKeys() {
            const totalQ = getTotalQuestions();
            for (let i = 1; i <= totalQ; i++) {
                appState.answerKeys[i] = Math.floor(Math.random() * sheetLayout.choices);
            }
            renderAnswerKeyGrid();
            saveToLocalStorage(false);
            logEvent('สุ่มเฉลยทดสอบ', `ชุด "${appState.examName}"`);
            saveToLocalStorage(false);
            showToast('สุ่มเฉลยคำตอบใหม่เรียบร้อยแล้ว', 'info');
        }

        function getSubjectForQuestion(qNum) {
            return appState.subjects.find(s => qNum >= s.start && qNum <= s.end);
        }

        function renderAnswerKeyGrid() {
            const container = document.getElementById('answer-key-container');
            const totalQ = getTotalQuestions();
            const labels = getChoiceLabels();
            container.innerHTML = '';

            if (totalQ === 0) {
                container.innerHTML = '<p class="text-sm text-slate-400 col-span-2 text-center py-8">กรุณากำหนดช่วงข้อในรายวิชาด้านซ้าย</p>';
                return;
            }

            for (let q = 1; q <= totalQ; q++) {
                const sub = getSubjectForQuestion(q);
                const selectedIdx = appState.answerKeys[q] ?? 0;

                const row = document.createElement('div');
                row.className = 'flex items-center justify-between bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 rounded-xl px-3 py-2 transition-colors';
                
                let buttonsHtml = '';
                labels.forEach((lbl, idx) => {
                    const isSelected = selectedIdx === idx;
                    const btnClass = isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm font-bold'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400';
                    buttonsHtml += `
                        <button onclick="setAnswerKey(${q}, ${idx})" 
                            class="w-7 h-7 rounded-full border text-xs flex items-center justify-center transition-all ${btnClass}">
                            ${lbl}
                        </button>
                    `;
                });

                row.innerHTML = `
                    <div class="flex items-center gap-2">
                        <span class="w-7 text-xs font-bold text-slate-700">ข้อ ${q}</span>
                        <span class="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500 truncate max-w-[85px]">
                            ${sub ? sub.name : 'ไม่ระบุวิชา'}
                        </span>
                    </div>
                    <div class="flex items-center gap-1.5">
                        ${buttonsHtml}
                    </div>
                `;
                container.appendChild(row);
            }
        }

        // =========================================================================
        // 4.5 TAB 2: STUDENT MANAGEMENT (CRUD, BULK IMPORT, LOOKUP)
        // =========================================================================
        function findStudentById(studentId) {
            if (!studentId || /\?/.test(String(studentId))) return null;
            const key = normalizeStudentId(studentId);
            if (!key) return null;
            return appState.students.find(s => s.id === key || normalizeStudentId(s.id) === key) || null;
        }

        function saveStudentForm() {
            const idInput = document.getElementById('input-student-id');
            const nameInput = document.getElementById('input-student-name');
            const roomInput = document.getElementById('input-student-room');

            const id = normalizeStudentId(idInput.value);
            const name = nameInput.value.trim();
            const room = roomInput.value.trim() || '-';
            const no = (document.getElementById('input-student-no')?.value || '').replace(/[^0-9]/g, '');
            const setId = getFormSets().join(',');

            if (!isValidStudentId(id)) {
                showToast('รหัสนักเรียนใช้ได้เฉพาะ A-Z, 0-9 และ - (ยาวไม่เกิน 24 ตัว) เช่น 67001 หรือ KBS-2570-0123', 'warning');
                idInput.focus();
                return;
            }
            if (!name) {
                showToast('กรุณากรอกชื่อ-นามสกุลนักเรียน', 'warning');
                nameInput.focus();
                return;
            }

            if (editingStudentId) {
                // Update existing student
                if (id !== editingStudentId && findStudentById(id)) {
                    showToast(`รหัสนักเรียน ${id} มีอยู่ในระบบแล้ว`, 'error');
                    return;
                }
                const target = findStudentById(editingStudentId);
                if (target) {
                    if (target.id !== id) appState.deletedStudentIds = (appState.deletedStudentIds || []).concat(target.id);
                    target.id = id;
                    target.name = name;
                    target.room = room;
                    target.no = no;
                    target.setId = setId;
                }
                cancelEditStudent();
                showToast(`แก้ไขข้อมูลนักเรียนรหัส ${id} เรียบร้อยแล้ว`, 'success');
            } else {
                // Add new student
                if (findStudentById(id)) {
                    showToast(`รหัสนักเรียน ${id} มีอยู่ในระบบแล้ว`, 'error');
                    return;
                }
                appState.students.push({ id, name, room, no, setId });
                appState.students.sort((a, b) => a.id.localeCompare(b.id));
                idInput.value = '';
                nameInput.value = '';
                if (document.getElementById('input-student-no')) document.getElementById('input-student-no').value = '';
                setFormSets(studentCard ? [studentCard] : []);
                showToast(`เพิ่มนักเรียน ${name} (${id}) เรียบร้อยแล้ว`, 'success');
            }

            saveToLocalStorage(false);
            updateHeaderSummaries();
            renderStudentsTable();
            populateStudentDropdowns();
        }

        function editStudent(id) {
            const stu = findStudentById(id);
            if (!stu) return;

            editingStudentId = stu.id;
            document.getElementById('input-student-id').value = stu.id;
            document.getElementById('input-student-name').value = stu.name;
            document.getElementById('input-student-room').value = stu.room === '-' ? '' : stu.room;
            document.getElementById('input-student-no').value = stu.no || '';
            setFormSets(setsOf(stu));

            document.getElementById('student-form-title').innerHTML = `
                <i data-lucide="edit-3" class="w-4 h-4 text-amber-600"></i>
                แก้ไขข้อมูลนักเรียน (${escHtml(stu.id)})
            `;
            document.getElementById('btn-submit-student').innerHTML = `
                <i data-lucide="save" class="w-4 h-4"></i>
                <span>บันทึกการแก้ไข</span>
            `;
            document.getElementById('btn-cancel-edit-student').classList.remove('hidden');
            lucide.createIcons();
        }

        function cancelEditStudent() {
            editingStudentId = null;
            document.getElementById('input-student-id').value = '';
            document.getElementById('input-student-name').value = '';
            document.getElementById('input-student-room').value = '';
            document.getElementById('input-student-no').value = '';
            setFormSets([]);
            document.getElementById('student-form-title').innerHTML = `
                <i data-lucide="user-plus" class="w-4 h-4 text-indigo-600"></i>
                เพิ่มรายชื่อนักเรียน
            `;
            document.getElementById('btn-submit-student').innerHTML = `
                <i data-lucide="plus-circle" class="w-4 h-4"></i>
                <span>บันทึกข้อมูลนักเรียน</span>
            `;
            document.getElementById('btn-cancel-edit-student').classList.add('hidden');
            lucide.createIcons();
        }

        function deleteStudent(id) {
            appState.students = appState.students.filter(s => s.id !== id);
            appState.deletedStudentIds = (appState.deletedStudentIds || []).concat(id);
            if (editingStudentId === id) cancelEditStudent();
            saveToLocalStorage(false);
            updateHeaderSummaries();
            renderStudentsTable();
            populateStudentDropdowns();
            showToast(`ลบนักเรียนรหัส ${id} แล้ว`, 'info');
        }

        function clearAllStudents() {
            if (appState.students.length === 0) return;
            appState.deletedStudentIds = (appState.deletedStudentIds || []).concat(appState.students.map(s => s.id));
            appState.students = [];
            cancelEditStudent();
            saveToLocalStorage(false);
            updateHeaderSummaries();
            renderStudentsTable();
            populateStudentDropdowns();
            showToast('ล้างรายชื่อนักเรียนทั้งหมดแล้ว', 'info');
        }

        function loadSampleStudents() {
            const samples = [
                { id: '67001', name: 'เด็กชายสมชาย ใจดี', room: 'ม.3/1' },
                { id: '67002', name: 'เด็กหญิงสมหญิง รักเรียน', room: 'ม.3/1' },
                { id: '67003', name: 'เด็กชายกิตติพงศ์ มุ่งมั่น', room: 'ม.3/1' },
                { id: '67004', name: 'เด็กหญิงปิยะธิดา สดใส', room: 'ม.3/2' },
                { id: '67005', name: 'เด็กชายธนากร เก่งกล้า', room: 'ม.3/2' },
                { id: '67006', name: 'เด็กหญิงณัฐนิชา พัฒนา', room: 'ม.3/2' },
                { id: '67007', name: 'เด็กชายวรพล สุขสันต์', room: 'ม.3/3' },
                { id: '67008', name: 'เด็กหญิงกัญญารัตน์ งามตา', room: 'ม.3/3' }
            ];
            let added = 0;
            samples.forEach(s => {
                if (!findStudentById(s.id)) {
                    appState.students.push(s);
                    added++;
                }
            });
            appState.students.sort((a, b) => a.id.localeCompare(b.id));
            saveToLocalStorage(false);
            updateHeaderSummaries();
            renderStudentsTable();
            populateStudentDropdowns();
            showToast(`เพิ่มรายชื่อตัวอย่าง ${added} คนเรียบร้อยแล้ว`, 'success');
        }

        function importBulkStudents() {
            const raw = document.getElementById('textarea-bulk-students').value.trim();
            if (!raw) {
                showToast('กรุณาวางข้อมูลรายชื่อนักเรียนก่อนนำเข้าครับ', 'warning');
                return;
            }

            const lines = raw.split(/\r?\n/);
            let importedCount = 0;
            let skippedCount = 0;
            const chosen = getBulkSets();

            lines.forEach(line => {
                const trimmed = line.trim();
                if (!trimmed) return;
                // Split by comma, tab, or pipe
                const parts = trimmed.split(/,|\t|\|/).map(p => p.trim());
                const id = normalizeStudentId(parts[0] || '');
                const name = parts[1] || '';
                const room = parts[2] || '-';
                const no = (parts[3] || '').replace(/[^0-9]/g, '');
                const setId = resolveSetIdFromText(parts[4] || '');

                if (isValidStudentId(id) && name) {
                    const existing = findStudentById(id);
                    if (existing) {
                        existing.name = name;
                        existing.room = room;
                        if (no) existing.no = no;
                        if (setId) addToSet(existing, setId);
                    } else {
                        appState.students.push({ id, name, room, no, setId });
                    }
                    const stu = findStudentById(id);
                    chosen.forEach(sid => addToSet(stu, sid));
                    importedCount++;
                } else {
                    skippedCount++;
                }
            });

            appState.students.sort((a, b) => a.id.localeCompare(b.id));
            document.getElementById('textarea-bulk-students').value = '';
            saveToLocalStorage(false);
            updateHeaderSummaries();
            renderStudentsTable();
            populateStudentDropdowns();

            if (importedCount > 0) {
                showToast(`นำเข้าสำเร็จ ${importedCount} คน` + (skippedCount > 0 ? ` (ข้ามข้อมูลไม่สมบูรณ์ ${skippedCount} บรรทัด)` : ''), 'success');
            } else {
                showToast('ไม่พบข้อมูลที่ถูกต้อง กรุณาตรวจสอบรูปแบบรหัสนักเรียน (A-Z, 0-9, -)', 'error');
            }
        }

        function filteredStudents() {
            const search = (document.getElementById('search-student-input')?.value || '').toLowerCase().trim();
            const setFilter = document.getElementById('filter-student-set')?.value || '';
            const room = document.getElementById('filter-student-room')?.value || '';
            return appState.students.filter(s => {
                const matchText = s.id.toLowerCase().includes(search) ||
                    String(s.no || '') === search ||
                    s.name.toLowerCase().includes(search) ||
                    (s.room && s.room.toLowerCase().includes(search)) ||
                    setsOf(s).some(id => getSetNameById(id).toLowerCase().includes(search));
                const matchSet = !setFilter || (setFilter === '__none__' ? hasNoSet(s) : inSet(s, setFilter));
                return matchText && matchSet && (!room || (s.room || '-') === room);
            });
        }

        function updateStudentBulkBar() {
            const sel = document.getElementById('filter-student-room');
            if (sel) {
                const prev = sel.value;
                sel.innerHTML = '';
                sel.add(new Option('ทุกห้อง', ''));
                Array.from(new Set(appState.students.map(s => s.room || '-')))
                    .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
                    .forEach(r => sel.add(new Option(r, r)));
                sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : '';
            }
        }

        function assignShownToActiveSet() {
            const list = filteredStudents().filter(s => !inSet(s, appState.activeSetId));
            if (!list.length) { showToast('รายชื่อที่แสดงอยู่ในชุดนี้ครบแล้ว', 'info'); return; }
                        const name = appState.examName || 'ไม่ระบุชื่อ';
            if (!confirm(`จัด ${list.length} คนที่แสดงอยู่ เข้าชุด "${name}" ใช่หรือไม่?`)) return;
            list.forEach(s => addToSet(s, appState.activeSetId));
            saveToLocalStorage(false);
            renderStudentsTable();
            populateStudentDropdowns();
            showToast(`จัด ${list.length} คนเข้าชุด "${name}" แล้ว`, 'success');
        }

        // การ์ดชุดข้อสอบในหน้ารายชื่อ: null = ยังไม่เลือก, '' = ทุกคน, '__none__' = ยังไม่จัดชุด, อื่นๆ = setId
        let studentCard = null, studentView = 'room';

        function selectStudentCard(value) {
            studentCard = value;
            const roomSel = document.getElementById('filter-student-room');
            if (roomSel) roomSel.value = '';
            const isSet = value && value !== '__none__';
            if (isSet && value !== appState.activeSetId) switchSet(value);
            if (!editingStudentId) setFormSets(isSet ? [value] : []);
            renderSetChecks(document.getElementById('bulk-student-sets'), isSet ? [value] : []);
            renderStudentsTable();
        }

        function setStudentView(view) { studentView = view; renderStudentsTable(); }

        // เลือกนักเรียนจากชุดอื่น (หรือที่ยังไม่จัดชุด) เข้าชุดที่เปิดอยู่ โดยยังอยู่ในชุดเดิมด้วย
        let pickerOpen = false, pickerSet = '';
        const pickerChecked = new Set();
        function toggleStudentPicker() { pickerOpen = !pickerOpen; pickerChecked.clear(); renderStudentPicker(); }
        function renderStudentPicker() {
            const box = document.getElementById('student-picker'), btn = document.getElementById('btn-pick-students');
            if (!box || !btn) return;
            const onSet = !!studentCard && studentCard !== '__none__';
            if (pickerSet !== studentCard) { pickerSet = studentCard; pickerOpen = false; pickerChecked.clear(); }
            btn.classList.toggle('hidden', !onSet);
            btn.textContent = pickerOpen ? 'ปิดรายการเลือก' : 'เพิ่มนักเรียนจากชุดอื่นเข้าชุดนี้';
            box.classList.toggle('hidden', !onSet || !pickerOpen);
            if (!onSet || !pickerOpen) { box.innerHTML = ''; return; }
            const prevFrom = document.getElementById('picker-from')?.value || '';
            const prevRoom = document.getElementById('picker-room')?.value || '';
            const outside = appState.students.filter(s => !inSet(s, appState.activeSetId));
            const froms = [['', 'จากทุกแหล่ง'], ['__none__', 'ยังไม่จัดชุด']].concat((appState.sets || [])
                .filter(x => x.id !== appState.activeSetId).map(x => [x.id, x.examName || 'ไม่ระบุชื่อ']));
            const from = froms.some(f => f[0] === prevFrom) ? prevFrom : '';
            const bySource = outside.filter(s => !from || (from === '__none__' ? hasNoSet(s) : inSet(s, from)));
            const rooms = Array.from(new Set(bySource.map(s => s.room || '-'))).sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
            const room = rooms.includes(prevRoom) ? prevRoom : '';
            const shown = bySource.filter(s => !room || (s.room || '-') === room).sort(compareStudents);
            const picked = shown.filter(s => pickerChecked.has(s.id)).length;
            const opt = (v, label, sel) => `<option value="${escHtml(v)}" ${v === sel ? 'selected' : ''}>${escHtml(label)}</option>`;
            const cls = 'text-xs bg-white border border-slate-300 rounded-xl px-2.5 py-1.5';
            box.innerHTML = `<div class="flex flex-wrap gap-2 items-center">
                    <select id="picker-from" aria-label="มาจากชุด" class="${cls}">${froms.map(f => opt(f[0], f[1], from)).join('')}</select>
                    <select id="picker-room" aria-label="ห้อง" class="${cls}">${opt('', 'ทุกห้อง', room)}${rooms.map(r => opt(r, 'ห้อง ' + r, room)).join('')}</select>
                    <label class="text-xs flex items-center gap-1.5"><input type="checkbox" id="picker-all" ${shown.length && picked === shown.length ? 'checked' : ''}> เลือกทั้งหมดที่แสดง</label>
                </div>
                <div class="mt-2 max-h-64 overflow-auto divide-y divide-slate-100 bg-white rounded-xl border border-slate-200">${shown.map(s => `<label class="flex items-center gap-2 px-3 py-2 text-xs">
                    <input type="checkbox" data-id="${escHtml(s.id)}" ${pickerChecked.has(s.id) ? 'checked' : ''}>
                    <span class="font-mono font-bold text-indigo-600">${escHtml(s.id)}</span><span class="flex-1">${escHtml(s.name)}</span><span class="text-slate-500">ห้อง ${escHtml(s.room || '-')}</span></label>`).join('') || '<p class="p-3 text-xs text-slate-500">ไม่มีนักเรียนให้เลือกแล้ว</p>'}</div>
                <button type="button" id="picker-add" class="mt-2 text-xs font-medium bg-indigo-600 text-white px-4 py-2 rounded-xl disabled:opacity-40" ${pickerChecked.size ? '' : 'disabled'}>เพิ่ม ${pickerChecked.size} คนเข้าชุดนี้</button>`;
            box.querySelector('#picker-from').onchange = box.querySelector('#picker-room').onchange = () => { pickerChecked.clear(); renderStudentPicker(); };
            box.querySelector('#picker-all').onchange = e => { shown.forEach(s => e.target.checked ? pickerChecked.add(s.id) : pickerChecked.delete(s.id)); renderStudentPicker(); };
            box.querySelectorAll('input[data-id]').forEach(c => c.onchange = () => { c.checked ? pickerChecked.add(c.dataset.id) : pickerChecked.delete(c.dataset.id); renderStudentPicker(); });
            box.querySelector('#picker-add').onclick = () => {
                const list = appState.students.filter(s => pickerChecked.has(s.id));
                list.forEach(s => addToSet(s, appState.activeSetId));
                pickerChecked.clear(); pickerOpen = false;
                saveToLocalStorage(false); renderStudentsTable(); populateStudentDropdowns();
                showToast(`เพิ่ม ${list.length} คนเข้าชุด "${appState.examName}" แล้ว`, 'success');
            };
        }

        function renderStudentCards() {
            const box = document.getElementById('student-set-cards');
            if (!box) return;
            const all = appState.students;
            const cards = (appState.sets || []).map(x => ({
                value: x.id,
                name: (x.id === appState.activeSetId ? appState.examName : x.examName) || 'ไม่ระบุชื่อ',
                list: all.filter(s => inSet(s, x.id))
            }));
            cards.push({ value: '__none__', name: 'ยังไม่จัดชุด', list: all.filter(hasNoSet) });
            box.innerHTML = '';
            cards.forEach(c => {
                const on = studentCard === c.value;
                const rooms = new Set(c.list.map(s => s.room || '-')).size;
                const b = document.createElement('button');
                b.type = 'button';
                b.setAttribute('aria-pressed', on);
                b.className = 'text-left rounded-2xl border-2 p-3 ' + (on ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-white hover:border-indigo-300');
                b.innerHTML = `<span class="block text-sm font-bold text-slate-800 break-words">${escHtml(c.name)}</span><span class="block text-xs text-slate-500 mt-1">${c.list.length} คน, ${rooms} ห้อง</span>`;
                b.onclick = () => selectStudentCard(c.value);
                box.appendChild(b);
            });
            document.getElementById('student-list-body').classList.toggle('hidden', studentCard === null);
            ['room', 'all'].forEach(v => {
                const b = document.getElementById('student-view-' + v), on = studentView === v;
                b.setAttribute('aria-pressed', on);
                b.className = 'text-xs font-medium px-3 py-1.5 rounded-lg ' + (on ? 'bg-indigo-600 text-white' : 'text-slate-600');
            });
        }

        function renderStudentsTable() {
            const tbody = document.getElementById('students-table-body');
            const emptyState = document.getElementById('students-empty-state');
            document.getElementById('students-total-label').textContent = appState.students.length;
            updateStudentBulkBar();
            const setSel = document.getElementById('filter-student-set');
            if (setSel) setSel.value = studentCard || '';
            renderStudentCards();
            renderStudentPicker();
            const filtered = filteredStudents().slice().sort(compareStudents);
            const bulk = document.getElementById('btn-assign-set');
            if (bulk) bulk.classList.toggle('hidden', studentCard !== '__none__');
            if (bulk) bulk.textContent = `จัดรายชื่อที่แสดง (${filtered.length} คน) เข้าชุด "${appState.examName || 'ไม่ระบุชื่อ'}"`;

            if (filtered.length === 0) {
                tbody.innerHTML = '';
                emptyState.classList.remove('hidden');
                return;
            }

            emptyState.classList.add('hidden');
            tbody.innerHTML = '';

            let lastRoom = null;
            filtered.forEach(stu => {
                const room = stu.room || '-';
                if (studentView === 'room' && room !== lastRoom) {
                    lastRoom = room;
                    const head = document.createElement('tr');
                    head.innerHTML = `<th colspan="6" class="bg-indigo-50 text-indigo-800 text-xs font-bold text-left py-2 px-3">ห้อง ${escHtml(room)} (${filtered.filter(s => (s.room || '-') === room).length} คน)</th>`;
                    tbody.appendChild(head);
                }
                const tr = document.createElement('tr');
                tr.className = 'hover:bg-slate-50/80 transition-colors';
                const mine = setsOf(stu);
                const chips = mine.map(id => `<button type="button" data-id="${escHtml(stu.id)}" data-set="${escHtml(id)}" onclick="updateStudentSetInline(this.dataset.id, this.dataset.set, true)" title="เอาออกจากชุดนี้" class="inline-block text-xs bg-indigo-50 text-indigo-700 rounded-lg px-2 py-0.5 mr-1 mb-1">${escHtml(getSetNameById(id) || 'ไม่ระบุชื่อ')} ✕</button>`).join('') || '<span class="block text-xs text-rose-600 mb-1">ยังไม่จัดชุด (สอบไม่ได้)</span>';
                const addOptions = (appState.sets || []).filter(x => !mine.includes(x.id)).map(x => `<option value="${escHtml(x.id)}">${escHtml(getSetNameById(x.id) || 'ไม่ระบุชื่อ')}</option>`).join('');
                const setCell = chips + (addOptions ? `<select data-id="${escHtml(stu.id)}" aria-label="เพิ่มชุดข้อสอบ" onchange="updateStudentSetInline(this.dataset.id, this.value)" class="block text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white max-w-[140px]"><option value="">+ เพิ่มชุด</option>${addOptions}</select>` : '');
                tr.innerHTML = `
                    <td class="py-2.5 px-3 text-slate-600 font-medium">${escHtml(stu.no || '-')}</td>
                    <td class="py-2.5 px-3 font-mono font-bold text-indigo-600 tracking-wider">${escHtml(stu.id)}</td>
                    <td class="py-2.5 px-3 font-medium text-slate-800">${escHtml(stu.name)}</td>
                    <td class="py-2.5 px-3 text-slate-600">
                        <span class="bg-slate-100 text-slate-700 text-xs px-2 py-0.5 rounded-lg">${escHtml(stu.room || '-')}</span>
                    </td>
                    <td class="py-2.5 px-3">
                        ${setCell}
                    </td>
                    <td class="py-2.5 px-3 text-right space-x-1">
                        <button data-id="${escHtml(stu.id)}" onclick="editStudent(this.dataset.id)" title="แก้ไข" class="text-slate-400 hover:text-indigo-600 p-1 rounded-lg transition-colors">
                            <i data-lucide="edit-2" class="w-4 h-4"></i>
                        </button>
                        <button data-id="${escHtml(stu.id)}" onclick="deleteStudent(this.dataset.id)" title="ลบ" class="text-slate-400 hover:text-rose-600 p-1 rounded-lg transition-colors">
                            <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
            lucide.createIcons();
        }

        // สถานะการตรวจของนักเรียนในชุดข้อสอบที่เลือกอยู่: here = ตรวจชุดนี้แล้ว, other = ตรวจชุดอื่นไปแล้ว (ไม่ใช่ชุดนี้)
        function studentCheckStatus() {
            const here = new Set(), other = new Set();
            (appState.results || []).forEach(r => {
                const sid = r.setId || (appState.resultSet || {})[r.id] || (appState.sets && appState.sets[0] ? appState.sets[0].id : '');
                const key = normalizeStudentId(r.studentId);
                if (!key) return;
                (sid === appState.activeSetId ? here : other).add(key);
            });
            other.forEach(k => { if (here.has(k)) other.delete(k); });  // ตรวจทั้งสองชุด: ยังนับเป็นของชุดนี้
            return { here, other };
        }
        function hideOtherSetStudents() {
            const cb = document.getElementById('hide-other-set-students');
            return cb ? cb.checked : true;
        }
        // รายชื่อให้เลือก/ค้นหาตอนสแกน: ซ่อนคนที่ตรวจชุดอื่นแล้ว (ปิดได้ด้วยช่องติ๊ก)
        function scanCandidateStudents() {
            return { list: sheetStudents(), hidden: 0, st: studentCheckStatus() };
        }
        function populateScanQuickPick() {
            const scanSel = document.getElementById('scanned-student-quick-pick');
            if (!scanSel) return;
            const c = scanCandidateStudents();
            const prev = scanSel.value;
            scanSel.innerHTML = '<option value="">เลือกจากรายชื่อ...</option>';
            c.list.forEach(s => {
                const done = c.st.here.has(normalizeStudentId(s.id));
                scanSel.innerHTML += `<option value="${escHtml(s.id)}">${escHtml(s.id)} - ${escHtml(s.name)}${done ? ' ✓ ตรวจแล้ว' : ''}</option>`;
            });
            if (prev && c.list.some(s => s.id === prev)) scanSel.value = prev;
            const cnt = document.getElementById('hide-other-count');
            if (cnt) cnt.textContent = c.hidden ? ` (${c.hidden} คน)` : '';
        }

        function populateStudentDropdowns() {
            if (typeof populateBatchRooms === 'function') populateBatchRooms();
            const sheetSel = document.getElementById('sheet-student-selector');
            const scanSel = document.getElementById('scanned-student-quick-pick');

            if (sheetSel) {
                const prevSheetVal = sheetSel.value;
                sheetSel.innerHTML = '<option value="">-- กระดาษเปล่าทั่วไป (ไม่ระบุชื่อ) --</option>';
                sheetStudents().slice().sort(compareStudents).forEach(s => {
                    sheetSel.innerHTML += `<option value="${escHtml(s.id)}">${escHtml(s.no ? 'เลขที่ ' + s.no + ' ' : '')}${escHtml(s.id)} - ${escHtml(s.name)} (${escHtml(s.room)})</option>`;
                });
                if (prevSheetVal && sheetStudents().some(x => x.id === prevSheetVal)) {
                    sheetSel.value = prevSheetVal;
                }
            }

            populateScanQuickPick();
        }

        // =========================================================================
        // 5. TAB 3: STANDARD OMR ANSWER SHEET GENERATOR (CANVAS)
        // =========================================================================
        // Shared coordinate calculator so Generator and OMR Scanner use exact same layout!
        function getSheetCoordinates(totalQuestions) {
            const coords = {
                markers: allMarkerSpecs(sheetLayout.markers),
                studentIdBubbles: [], // [digitCol 0..4][numRow 0..9] -> {x, y, r}
                questionBubbles: {}   // qNum -> [{x, y, r}, {x, y, r}, {x, y, r}, {x, y, r}]
            };

            // Student ID Grid (5 digits, 0-9) positioned top-right area
            const _sid = sheetLayout.studentId || { startX: 0, startY: 0, colGap: 0, rowGap: 0, radius: 0 };
            const idStartX = _sid.startX;
            const idStartY = _sid.startY;
            const idColGap = _sid.colGap;
            const idRowGap = _sid.rowGap;
            const idRadius = _sid.radius;

            const _ig = idGeom();
            for (let col = 0; col < (_ig ? _ig.digits : 0); col++) {
                const colArr = [];
                for (let num = 0; num <= 9; num++) {
                    colArr.push({
                        x: _ig.startX + col * idColGap,
                        y: idStartY + num * idRowGap,
                        r: idRadius
                    });
                }
                coords.studentIdBubbles.push(colArr);
            }

            // Question Bubble Grid (up to 4 columns x 25 rows = 100 questions)
            const qStartY = sheetLayout.questionStartY;
            const qRowGap = sheetLayout.rowGap;
            const qRadius = sheetLayout.bubbleRadius;
            const colPositionsX = sheetLayout.columnX;
            const choiceGap = sheetLayout.choiceGap;
            const perCol = sheetLayout.questionsPerColumn;

            const maxQ = Math.min(getLayoutCapacity(), Math.max(1, totalQuestions));
            for (let q = 1; q <= maxQ; q++) {
                const colIdx = Math.floor((q - 1) / perCol);
                const rowIdx = (q - 1) % perCol;
                const baseX = colPositionsX[colIdx];
                const baseY = sheetLayout.rowYs ? sheetLayout.rowYs[rowIdx] : qStartY + rowIdx * qRowGap;

                const choices = [];
                for (let c = 0; c < sheetLayout.choices; c++) {
                    choices.push({
                        x: baseX + c * choiceGap,
                        y: baseY,
                        r: qRadius
                    });
                }
                coords.questionBubbles[q] = choices;
            }

            return coords;
        }

        function drawOMRSheetOnCanvas(canvas, options = {}) {
            const { filledStudentId = null, filledAnswers = null, studentInfo = null, fillIdBubbles = true, filledAbsent = false, filledCancel = false } = options;
            const ctx = canvas.getContext('2d');
            const totalQ = Math.min(getLayoutCapacity(), Math.max(1, getTotalQuestions()));
            const labels = getChoiceLabels();
            const coords = getSheetCoordinates(totalQ);
            const resolvedStudent = studentInfo || (filledStudentId ? findStudentById(filledStudentId) : null);

            // ---------- โทนสีเดียว: ขาว / ดำ / เทา (อ่านง่าย พิมพ์ขาวดำได้ชัด) ----------
            const INK = '#111827', TEXT2 = '#374151', MUTED = '#6b7280', LINE = '#9ca3af', TINT = '#f3f4f6', CHIP = '#e5e7eb';
            const subjList = appState.subjects || [];

            const rr = (x, y, w, h, r) => {
                ctx.beginPath();
                ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
                ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
                ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
                ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
            };
            const card = (x, y, w, h, r, fill, stroke, lw) => {
                rr(x, y, w, h, r);
                if (fill) { ctx.fillStyle = fill; ctx.fill(); }
                if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.setLineDash([]); ctx.stroke(); }
            };
            const tx = (s, x, y, font, align, maxW, color) => {
                ctx.fillStyle = color || INK; ctx.font = font; ctx.textAlign = align || 'left';
                if (maxW) ctx.fillText(s, x, y, maxW); else ctx.fillText(s, x, y);
            };
            const hl = (x1, x2, y, color, lw, dash) => {
                ctx.strokeStyle = color; ctx.lineWidth = lw || 1; ctx.setLineDash(dash || []);
                ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.setLineDash([]);
            };
            const ring = (c, filled, color, lw) => {
                ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
                ctx.fillStyle = filled ? INK : '#ffffff'; ctx.fill();   // ข้างในวงเป็นสีขาวเสมอ
                ctx.strokeStyle = color; ctx.lineWidth = lw || 1.5; ctx.setLineDash([]); ctx.stroke();
            };

            // 1. พื้นหลัง + กรอบหน้ากระดาษ
            const _st = sheetStyle();
            drawSheetBackground(ctx, _st);
            // ย่อ/ขยับกระดาษคำตอบทั้งชุด (จุดมาร์ก หัวกระดาษ ช่องฝน) บนหน้ากระดาษ — พื้นหลังไม่เคลื่อนตาม
            const _xf = getContentXf();
            ctx.save();
            ctx.translate(_xf.x, _xf.y);
            ctx.scale(_xf.s, _xf.s);
            card(20.5, 20.5, SHEET_W - 41, SHEET_H - 41, 10, null, LINE, 1);

            // 2. จุดมาร์ก (สี่เหลี่ยมดำทึบ ห้ามเปลี่ยนสี/ตำแหน่ง) · มีพื้นหลังลาย: เว้นขอบขาวรอบจุดเพื่อให้สแกนหาจุดเจอ
            if (_st.bg !== 'none') {
                ctx.fillStyle = '#ffffff';
                coords.markers.forEach(m => {
                    const s = m.size / 2 + 9;
                    const g = ctx.createRadialGradient(m.x, m.y, s * 0.9, m.x, m.y, s * 2);
                    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
                    ctx.fillStyle = g; ctx.fillRect(m.x - s * 2, m.y - s * 2, s * 4, s * 4);
                    ctx.fillStyle = '#ffffff'; ctx.fillRect(m.x - s, m.y - s, 2 * s, 2 * s);
                });
            }
            ctx.fillStyle = '#000000';
            coords.markers.forEach(m => { ctx.fillRect(m.x - m.size / 2, m.y - m.size / 2, m.size, m.size); });

            // 3. ชื่อกระดาษ
            if (SHEET_ART.banner) {
                // ภาพหัวกระดาษแทนข้อความ: วางพอดีกรอบ 395x84 ชิดซ้าย
                const im = SHEET_ART.banner, k = Math.min(395 / im.width, 84 / im.height);
                ctx.drawImage(im, 85, 28, im.width * k, im.height * k);
            } else if (_st.bg === 'banner' && SHEET_ART.top && !_st.overText) {
                // ใช้ภาพแบนเนอร์บนที่อัปโหลดเป็นหัวกระดาษ (ภาพมีชื่อโครงการ/โลโก้อยู่แล้ว จึงไม่วาดข้อความทับ)
            } else if (_st.bg === 'banner') {
                // หัวกระดาษแบบแบนเนอร์: โลโก้วงกลมมีขอบทอง + ป้ายชื่อโครงการ + ชื่อกระดาษ + ชื่อโรงเรียนมีเส้นข้าง
                const C1 = _st.c1, C2 = _st.c2, logo = SHEET_ART.logo;
                let tX = 85;
                if (logo) {
                    const R = 31, cx = 85 + R + 3, cy = 66;
                    ctx.beginPath(); ctx.arc(cx, cy, R + 3, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
                    ctx.strokeStyle = C2; ctx.lineWidth = 3; ctx.stroke();
                    ctx.beginPath(); ctx.arc(cx, cy, R + 5.5, 0, Math.PI * 2); ctx.strokeStyle = C1; ctx.lineWidth = 1.2; ctx.stroke();
                    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
                    const k = Math.max(2 * R / logo.width, 2 * R / logo.height);
                    ctx.drawImage(logo, cx - logo.width * k / 2, cy - logo.height * k / 2, logo.width * k, logo.height * k);
                    ctx.restore();
                    tX = cx + R + 14;
                }
                const mW = 478 - tX, hasProj = !!_st.project.trim();
                const al = _st.align === 'auto' ? 'center' : _st.align;
                const cx2 = al === 'left' ? tX : (al === 'right' ? 478 : tX + mW / 2);
                const ox = w => al === 'left' ? cx2 : (al === 'right' ? cx2 - w : cx2 - w / 2);
                if (hasProj) {
                    ctx.font = 'bold 12.5px Prompt, sans-serif';
                    const pw = Math.min(mW - 20, ctx.measureText(_st.project).width + 30);
                    card(ox(pw), 30, pw, 21, 10.5, C1, C2, 1.4);
                    tx(_st.project, ox(pw) + pw / 2, 44.5, 'bold 12.5px Prompt, sans-serif', 'center', pw - 20, '#ffffff');
                }
                const tsz = _st.titleSize || 29;
                tx(_st.title, cx2, hasProj ? 79 : 70, `bold ${tsz}px Prompt, sans-serif`, al, mW, C1);
                ctx.fillStyle = C2; rr(ox(76), hasProj ? 84 : 76, 76, 3.5, 1.75); ctx.fill();
                tx(_st.subtitle, cx2, hasProj ? 102 : 96, 'bold 10.5px Prompt, sans-serif', al, mW - 70, C1);
                if (_st.extra) tx(_st.extra, cx2, 115, '600 9px Prompt, sans-serif', al, mW, C1);
                if (_st.subtitle && al === 'center') {
                    ctx.font = 'bold 10.5px Prompt, sans-serif';
                    const sw = Math.min(mW - 70, ctx.measureText(_st.subtitle).width) / 2, sy = hasProj ? 98.5 : 92.5;
                    hl(Math.max(tX, cx2 - sw - 38), cx2 - sw - 6, sy, C1, 1.2);
                    hl(cx2 + sw + 6, Math.min(478, cx2 + sw + 38), sy, C1, 1.2);
                }
            } else {
                const logo = SHEET_ART.logo;
                let tX = 85;
                if (logo) {
                    const k = Math.min(62 / logo.width, 62 / logo.height);
                    ctx.drawImage(logo, 85, 34, logo.width * k, logo.height * k);
                    tX = 85 + logo.width * k + 10;
                }
                const mW = 478 - tX, hasProj = !!_st.project.trim();
                const al = _st.align === 'auto' ? 'left' : _st.align;
                const ax = al === 'left' ? tX : (al === 'right' ? 478 : tX + mW / 2);
                const lw = Math.max(160, mW * 0.6), lx = al === 'left' ? tX : (al === 'right' ? 478 - lw : ax - lw / 2);
                if (hasProj) tx(_st.project, ax, 47, 'bold 11.5px Prompt, sans-serif', al, mW, TEXT2);
                tx(_st.title, ax, hasProj ? 76 : 84, `bold ${_st.titleSize || 26}px Prompt, sans-serif`, al, mW, INK);
                tx(_st.subtitle, ax, hasProj ? 92 : 100, '600 9.5px Prompt, sans-serif', al, mW, MUTED);
                hl(lx, Math.min(478, lx + lw), hasProj ? 103 : 109, INK, 1.6);
                if (_st.extra) tx(_st.extra, ax, 116, '600 9px Prompt, sans-serif', al, mW, TEXT2);
            }

            // 4. ช่อง "กรรมการคุมสอบ กรณีขาดสอบ" (อยู่เหนือกล่องรหัสนักเรียน กว้างเท่ากัน)
            if (sheetLayout.absent) {
                const A = sheetLayout.absent;
                const _AG = sheetLayout.studentId ? idGeom() : null;
                const abx = _AG ? _AG.boxX0 : A.x - 178, abw = _AG ? _AG.boxW : 200;
                const aby = A.y - 17, abh = 54;
                card(abx, aby, abw, abh, 8, '#ffffff', INK, 1.2);
                tx('กรรมการคุมสอบ  กรณีขาดสอบ', abx + 10, aby + 13, 'bold 11.5px Prompt, sans-serif', 'left', A.x - 14 - (abx + 10), INK);
                tx('(ใช้ดินสอ 2B เท่านั้น)', abx + 10, aby + 24, '7.5px Prompt, sans-serif', 'left', A.x - 14 - (abx + 10), MUTED);
                hl(abx + 10, abx + abw - 10, aby + 42, MUTED, 0.9, [2, 2]);
                tx('(ลายมือชื่อกรรมการคุมสอบ)', abx + abw / 2, aby + 50, '7.5px Prompt, sans-serif', 'center', abw - 20, MUTED);
                ring(A, filledAbsent, INK, 1.6);
            }

            // 5. ข้อมูลผู้สอบ
            const S = resolvedStudent;
            const field = (x, y, w, h, label, value, mono, lift = 0) => {
                card(x, y, w, h, 6, '#ffffff', MUTED, 1);
                tx(label, x + 9, y + 12, '600 8.5px Prompt, sans-serif', 'left', w - 16, MUTED);
                if (value) tx(String(value), x + 9, y + h - 8 - lift, mono ? 'bold 14px monospace' : '600 14px Prompt, sans-serif', 'left', w - 18, INK);
                else hl(x + 9, x + w - 9, y + h - 8 - lift, LINE, 0.9, [2, 3]);
            };
            field(85, 122, 222, 44, 'ชื่อ - นามสกุล', S ? S.name : '', false, 4);
            card(313, 122, 167, 44, 6, '#ffffff', MUTED, 1);
            tx('ลงชื่อ ผู้เข้าสอบ', 322, 134, '600 8.5px Prompt, sans-serif', 'left', 151, MUTED);
            hl(322, 471, 154, LINE, 0.9, [2, 3]);
            tx('(ลายมือชื่อผู้เข้าสอบ)', 396.5, 162, '7.5px Prompt, sans-serif', 'center', 151, MUTED);
            field(85, 172, 140, 44, 'ชั้น / ห้อง', S ? (S.room || '-') : '');
            field(231, 172, 76, 44, 'เลขที่', S ? (S.no || '-') : '');
            field(313, 172, 167, 44, 'รหัสนักเรียน', S ? S.id : '', true);
            field(85, 222, 395, 38, 'ชุดข้อสอบ / วิชาที่สอบ', String(appState.examName || ''));
            // ช่องลายเซ็นกรรมการคุมสอบ 2 คน (ใต้กล่องชุดข้อสอบ)
            [['ลงชื่อ กรรมการคุมสอบคนที่ 1', 85], ['ลงชื่อ กรรมการคุมสอบคนที่ 2', 286]].forEach(([label, bx]) => {
                card(bx, 266, 194, 44, 6, '#ffffff', MUTED, 1);
                tx(label, bx + 9, 278, '600 8.5px Prompt, sans-serif', 'left', 176, MUTED);
                hl(bx + 9, bx + 185, 298, LINE, 0.9, [2, 3]);
                tx('(ลายมือชื่อกรรมการคุมสอบ)', bx + 97, 306, '7.5px Prompt, sans-serif', 'center', 176, MUTED);
            });

            // 6. รหัสนักเรียน
            const hasId = !!sheetLayout.studentId;
            if (hasId) {
                const _L = sheetLayout.studentId;
                const _G = idGeom(), _fid = idDigitString(filledStudentId);
                const _bx0 = _G.boxX0, _bw = _G.boxW, _by0 = _L.startY - 50, _bh = 9 * _L.rowGap + 66;
                card(_bx0, _by0, _bw, _bh, 8, '#ffffff', INK, 1.4);
                ctx.save();
                rr(_bx0, _by0, _bw, _bh, 8); ctx.clip();
                ctx.fillStyle = INK; ctx.fillRect(_bx0, _by0, _bw, 22);
                ctx.restore();
                const _chip = _G.prefix && _G.shift >= 30;
                tx(_G.prefix && !_chip ? `รหัส ${_G.prefix}${'#'.repeat(_G.digits)} · ฝนให้เต็มวง` : 'รหัสนักเรียน · ฝนให้เต็มวง', _bx0 + _bw / 2, _by0 + 15, 'bold 11.5px Prompt, sans-serif', 'center', _bw - 10, '#ffffff');
                if (_chip) tx(_G.prefix, _bx0 + 5, _L.startY - 13, 'bold 11px monospace', 'left', _G.shift + 14, INK);
                coords.studentIdBubbles.forEach((colB, ci) => {
                    const top = Math.max(colB[0].y - 11, _L.startY - 8);  // ไม่ให้ทับช่องสี่เหลี่ยม
                    if (ci % 2 === 0) { ctx.fillStyle = TINT; rr(colB[0].x - 12, top, 24, colB[9].y + 11 - top, 8); ctx.fill(); }
                });
                for (let col = 0; col < _G.digits; col++) {
                    const bx = _G.startX + col * _L.colGap - 11;
                    card(bx, _L.startY - 27, 22, 17, 3, '#ffffff', INK, 1);
                    if (_fid && _fid[col]) tx(_fid[col], bx + 11, _L.startY - 14, 'bold 12px Inter, sans-serif', 'center', 0, INK);
                }
                const _fid2 = idDigitString(filledStudentId);
                for (let col = 0; col < coords.studentIdBubbles.length; col++) {
                    for (let num = 0; num <= 9; num++) {
                        const b = coords.studentIdBubbles[col][num];
                        const isFilled = fillIdBubbles && _fid2 && _fid2[col] === String(num);
                        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
                        if (isFilled) { ctx.fillStyle = INK; ctx.fill(); }
                        else {
                            ctx.fillStyle = '#ffffff'; ctx.fill();
                            ctx.strokeStyle = TEXT2; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.stroke();
                            tx(String(num), b.x, b.y + 3.5, '10px Inter, sans-serif', 'center', 0, TEXT2);
                        }
                    }
                }
            }
            if (sheetLayout.studentIdRegion) {
                const R = sheetLayout.studentIdRegion;
                card(R.x, R.y, R.w, R.h, 4, '#ffffff', INK, 1.2);
                tx('รหัสผู้สมัคร', R.x + 4, R.y + 11, '9px Prompt, sans-serif', 'left', 0, MUTED);
                if (filledStudentId) tx(String(filledStudentId), R.x + R.w / 2, R.y + R.h * 0.78, `bold ${Math.min(22, Math.max(10, R.h * 0.4))}px monospace`, 'center', R.w - 8, INK);
            }

            // 7. หัวข้อกลุ่มข้อสอบ (ตัวอักษรอย่างเดียว ไม่ใช้สี)
            {
                const subs = subjList.slice(0, 8);
                let fs = 10;
                const lab = subs.map((s, i) => `ส่วนที่ ${i + 1}: ${s.name} (ข้อ ${s.start}–${s.end})`);
                ctx.font = `bold ${fs}px Prompt, sans-serif`;
                const widthOf = () => lab.reduce((a2, s) => a2 + ctx.measureText(s).width + 16 + 5, 0);
                while (fs > 7 && widthOf() > SHEET_W - 150) { fs -= 0.5; ctx.font = `bold ${fs}px Prompt, sans-serif`; }
                let sx = (sheetLayout.columnX[0] || 110) - 35;   // เริ่มตรงขอบซ้ายของแถบ "ข้อ A B C D"
                lab.forEach((s, i) => {
                    // วางป้ายให้ตรงกับแถบ "ข้อ" ของคอลัมน์ที่ข้อแรกของส่วนนั้นอยู่ (ถ้าไม่ทับป้ายก่อนหน้า)
                    const cIdx = Math.floor((Number(subs[i].start) - 1) / sheetLayout.questionsPerColumn);
                    const colLeft = sheetLayout.columnX[cIdx] !== undefined ? sheetLayout.columnX[cIdx] - 35 : sx;
                    sx = Math.max(sx, colLeft);
                    const w = Math.min(ctx.measureText(s).width + 16, SHEET_W - 40 - sx);
                    if (w < 40) return;
                    card(sx, 315, w, 17, 4, TINT, LINE, 1);
                    tx(s, sx + 8, 326.8, `bold ${fs}px Prompt, sans-serif`, 'left', w - 12, INK);
                    sx += w + 5;
                });
            }

            // 8. ตารางคำตอบ
            const numCols = Math.ceil(totalQ / sheetLayout.questionsPerColumn);
            const colPositionsX = sheetLayout.columnX;
            const perColQ = sheetLayout.questionsPerColumn;
            const rowStep = sheetLayout.rowYs
                ? Math.min(...sheetLayout.rowYs.slice(1).map((y, i) => y - sheetLayout.rowYs[i]))
                : sheetLayout.rowGap;
            const colW = (sheetLayout.choices - 1) * sheetLayout.choiceGap;

            for (let c = 0; c < numCols; c++) {
                const startX = colPositionsX[c];
                const _hy = (sheetLayout.rowYs ? sheetLayout.rowYs[0] : sheetLayout.questionStartY) - 31;
                card(startX - 35, _hy, 35 + colW + 29, 20, 5, CHIP, null);
                tx('ข้อ', startX - 20, _hy + 14, 'bold 11px Prompt, sans-serif', 'center', 0, INK);
                labels.forEach((lbl, idx) => tx(lbl, startX + idx * sheetLayout.choiceGap, _hy + 14, 'bold 11px Prompt, sans-serif', 'center', 0, INK));
            }

            // เส้นประแบ่งกลุ่มวิชา
            subjList.forEach((sub) => {
                const q = Number(sub.start);
                if (!(q > 1 && q <= totalQ) || (q - 1) % perColQ === 0) return;
                const fb = coords.questionBubbles[q][0];
                hl(fb.x - 36, fb.x + colW + 30, fb.y - rowStep / 2, MUTED, 1, [3, 2]);
            });

            for (let q = 1; q <= totalQ; q++) {
                const choices = coords.questionBubbles[q];
                const firstBubble = choices[0];
                tx(`${q}`, firstBubble.x - 16, firstBubble.y + 4.5, 'bold 12px Inter, sans-serif', 'right', 0, INK);
                choices.forEach((b, cIdx) => {
                    const filledChoice = filledAnswers ? filledAnswers[q] : undefined;
                    const isFilled = Array.isArray(filledChoice) ? filledChoice.includes(cIdx) : filledChoice === cIdx;
                    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
                    if (isFilled) { ctx.fillStyle = INK; ctx.fill(); }
                    else {
                        ctx.fillStyle = '#ffffff'; ctx.fill();
                        ctx.strokeStyle = TEXT2; ctx.lineWidth = 1.2; ctx.setLineDash([]); ctx.stroke();
                        tx(labels[cIdx], b.x, b.y + 3.8, '10.5px Prompt, sans-serif', 'center', 0, TEXT2);
                    }
                });
            }

            // 9. ท้ายกระดาษ: ข้อควรระวัง + คำแนะนำ + ตัวอย่างการฝน
            const fy = 1008;
            card(78, 1004, 131, 61, 6, '#ffffff', MUTED, 1);
            tx('ข้อควรระวัง', 143, fy + 6, 'bold 10.5px Prompt, sans-serif', 'center', 0, INK);
            ['ห้ามพับ ขีดเขียน หรือทำให้', 'จุดสี่เหลี่ยมสีดำทุกจุด', 'บนกระดาษสกปรก'].forEach((s, i) => tx(s, 143, fy + 19 + i * 11, '8.5px Prompt, sans-serif', 'center', 120, TEXT2));
            card(249, 1004, 294, 61, 6, '#ffffff', MUTED, 1);
            tx('คำแนะนำ', 396, fy + 6, 'bold 10.5px Prompt, sans-serif', 'center', 0, INK);
            ['• ผู้เข้าสอบและกรรมการคุมสอบ ลงลายมือชื่อด้วยปากกา',
             '• ใช้ดินสอดำ 2B เท่านั้น ระบายวงกลมที่ต้องการให้เต็มวง',
             '• ถ้าต้องการแก้ไข ให้ใช้ยางลบลบให้สะอาดก่อน จึงระบายใหม่',
             '• ห้ามขีดเขียนสิ่งอื่นใดนอกเหนือจากที่ระบุไว้'].forEach((s, i) => tx(s, 258, fy + 19 + i * 11, '8.5px Prompt, sans-serif', 'left', 278, TEXT2));
            card(585, 1004, 131, 61, 6, '#ffffff', MUTED, 1);
            tx('ตัวอย่าง', 650, fy + 6, 'bold 10.5px Prompt, sans-serif', 'center', 0, INK);
            [['full', 'ถูกวิธี'], ['half', 'ผิดวิธี (ฝนไม่เต็ม)'], ['cross', 'ผิดวิธี (ขีดทับ)'], ['tick', 'ผิดวิธี (ติ๊กถูก)']].forEach(([kind, label], i) => {
                const x = 598, y = fy + 17 + i * 11;
                ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
                ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.stroke();
                ctx.fillStyle = INK;
                if (kind === 'full') { ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); }
                if (kind === 'half') { ctx.beginPath(); ctx.arc(x, y, 4.5, Math.PI / 2, Math.PI * 1.5); ctx.fill(); }
                if (kind === 'cross') { ctx.beginPath(); ctx.moveTo(x - 3.2, y - 3.2); ctx.lineTo(x + 3.2, y + 3.2); ctx.moveTo(x + 3.2, y - 3.2); ctx.lineTo(x - 3.2, y + 3.2); ctx.stroke(); }
                if (kind === 'tick') { ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x - 0.8, y + 2.6); ctx.lineTo(x + 3.6, y - 3.2); ctx.stroke(); }
                tx(label, x + 9, y + 3, (i === 0 ? 'bold ' : '') + '8.5px Prompt, sans-serif', 'left', 104, i === 0 ? INK : TEXT2);
            });
            if (_st.bg === 'banner') {
                card(80, 1069, 634, 18, 9, _st.c1, _st.c2, 1.4);
                tx(_st.footer || 'เครื่องจะตรวจข้อมูลตามที่ท่านระบาย  ·  กระดาษคำตอบ หน้า 1', 397, 1081.5, 'bold 10.5px Prompt, sans-serif', 'center', 610, '#ffffff');
            } else {
                card(80, 1069, 634, 18, 5, TINT, LINE, 1);
                tx(_st.footer || 'เครื่องจะตรวจข้อมูลตามที่ท่านระบาย  ·  กระดาษคำตอบ หน้า 1', 397, 1081.5, 'bold 10.5px Prompt, sans-serif', 'center', 610, INK);
            }
            ctx.restore();
        }

function renderAnswerSheetCanvas() {
            const canvas = document.getElementById('answer-sheet-canvas');
            if (!canvas) return;
            const _sc = Math.min(3, Math.max(2, (effectiveSheetZoom() / 100) * (window.devicePixelRatio || 1)));
            canvas.width = Math.round(SHEET_W * _sc); canvas.height = Math.round(SHEET_H * _sc);
            canvas.getContext('2d').setTransform(_sc, 0, 0, _sc, 0, 0);
            const selectedId = document.getElementById('sheet-student-selector')?.value || '';
            const stu = selectedId ? findStudentById(selectedId) : null;
            drawOMRSheetOnCanvas(canvas, {
                filledStudentId: stu ? stu.id : null,
                studentInfo: stu
            });
        }

        function downloadSimulatedSheet() {
            const totalQ = getTotalQuestions();
            const selectedId = document.getElementById('sheet-student-selector')?.value || '';
            let targetStudent = selectedId ? findStudentById(selectedId) : null;

            // If no specific student selected, pick one from appState.students or generate random 5-digit ID
            if (!targetStudent && appState.students.length > 0) {
                targetStudent = appState.students[Math.floor(Math.random() * appState.students.length)];
            }

            const _sf = idFormat();
            const simStudentId = targetStudent ? targetStudent.id : (_sf ? _sf.prefix : '') + String(Math.floor(Math.random() * Math.pow(10, _sf ? _sf.digits : 5))).padStart(_sf ? _sf.digits : 5, '0');
            const simAnswers = {};

            // Simulate realistic student answers (~80% correct, ~15% wrong, ~5% blank/double)
            for (let q = 1; q <= totalQ; q++) {
                const correctAns = appState.answerKeys[q] ?? 0;
                const rand = Math.random();
                if (rand < 0.78) {
                    simAnswers[q] = correctAns;
                } else if (rand < 0.94) {
                    simAnswers[q] = (correctAns + 1 + Math.floor(Math.random() * (sheetLayout.choices - 1))) % sheetLayout.choices;
                } else if (rand < 0.97) {
                    simAnswers[q] = null; // Blank
                } else {
                    simAnswers[q] = [0, 2]; // Double filled
                }
            }

            const offCanvas = document.createElement('canvas');
            offCanvas.width = SHEET_W;
            offCanvas.height = SHEET_H;
            drawOMRSheetOnCanvas(offCanvas, {
                filledStudentId: simStudentId,
                filledAnswers: simAnswers,
                studentInfo: targetStudent
            });

            const link = document.createElement('a');
            const labelName = targetStudent ? `${simStudentId}_${targetStudent.name}` : simStudentId;
            link.download = `กระดาษคำตอบจำลอง_${labelName}.png`;
            link.href = offCanvas.toDataURL('image/png');
            link.click();
            showToast(`ดาวน์โหลดกระดาษคำตอบจำลอง (${targetStudent ? targetStudent.name : 'รหัส ' + simStudentId}) แล้ว`, 'success');
        }

        // =========================================================================
        // 6. TAB 4: OMR IMAGE PROCESSING & GRADING ENGINE
        // =========================================================================
        function updateThresholdLabel(val) {
            document.getElementById('threshold-val-label').textContent = `${val}%`;
            if (lastScannedImageObj) {
                processOMRImage(lastScannedImageObj);
            }
        }

        // Generate a slightly tilted & noisy simulated photo and process it immediately
        function runDemoScan() {
            const totalQ = getTotalQuestions();
            let targetStudent = null;
            if (appState.students.length > 0) {
                targetStudent = appState.students[Math.floor(Math.random() * appState.students.length)];
            }
            const _sf = idFormat();
            const simStudentId = targetStudent ? targetStudent.id : (_sf ? _sf.prefix : '') + String(Math.floor(Math.random() * Math.pow(10, _sf ? _sf.digits : 5))).padStart(_sf ? _sf.digits : 5, '0');
            const simAnswers = {};

            for (let q = 1; q <= totalQ; q++) {
                const correctAns = appState.answerKeys[q] ?? 0;
                const rand = Math.random();
                if (rand < 0.80) {
                    simAnswers[q] = correctAns;
                } else if (rand < 0.95) {
                    simAnswers[q] = (correctAns + 1) % sheetLayout.choices;
                } else {
                    simAnswers[q] = null;
                }
            }

            // 1. Draw clean filled sheet
            const cleanCanvas = document.createElement('canvas');
            cleanCanvas.width = SHEET_W;
            cleanCanvas.height = SHEET_H;
            drawOMRSheetOnCanvas(cleanCanvas, {
                filledStudentId: simStudentId,
                filledAnswers: simAnswers,
                studentInfo: targetStudent
            });

            // 2. Simulate real camera capture (slight rotation + paper background + lighting)
            const photoCanvas = document.createElement('canvas');
            photoCanvas.width = 900;
            photoCanvas.height = 1240;
            const pCtx = photoCanvas.getContext('2d');

            // Desk background
            pCtx.fillStyle = '#cbd5e1';
            pCtx.fillRect(0, 0, photoCanvas.width, photoCanvas.height);

            // Slight tilt (-1.8 degrees)
            pCtx.save();
            pCtx.translate(photoCanvas.width / 2, photoCanvas.height / 2);
            pCtx.rotate((-1.8 * Math.PI) / 180);
            pCtx.shadowColor = 'rgba(0,0,0,0.25)';
            pCtx.shadowBlur = 20;
            pCtx.drawImage(cleanCanvas, -SHEET_W / 2, -SHEET_H / 2);
            pCtx.restore();

            const img = new Image();
            img.onload = function() {
                lastScannedImageObj = img;
                processOMRImage(img);
                const msg = targetStudent
                    ? `สแกนสำเร็จ! พบนักเรียน: ${targetStudent.name} (${simStudentId})`
                    : `สแกนทดสอบสำเร็จ! อ่านรหัสนักเรียน: ${simStudentId}`;
                showToast(msg, 'success');
            };
            img.src = photoCanvas.toDataURL('image/png');
        }

        const PHOTO_MAX = 2400; // keep enough detail for ID OCR without holding a 12-50 MP image
        function shrinkToCanvas(src, w, h) {
            const k = Math.min(1, PHOTO_MAX / Math.max(w, h));
            const c = document.createElement('canvas');
            c.width = Math.round(w * k); c.height = Math.round(h * k);
            c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
            return c;
        }
        function processPhoto(canvas) {
            if (lastScannedImageObj && lastScannedImageObj.getContext) { lastScannedImageObj.width = 0; }
            lastScannedImageObj = canvas;
            try {
                processOMRImage(canvas);
                showToast('ประมวลผลภาพกระดาษคำตอบแล้ว', 'success');
            } catch (e) {
                console.error(e);
                showToast('ประมวลผลภาพไม่สำเร็จ: ' + (e.message || e), 'error');
            }
        }
        // รูปจากกล้องมือถือ (12-48 ล้านพิกเซล): ถอดรหัสแบบย่อขนาดตั้งแต่ต้น ไม่โหลดภาพเต็มลงหน่วยความจำ
        // (เครื่องที่แรมน้อยจะรีโหลดหน้าเว็บเองถ้าโหลดภาพเต็ม ซึ่งเห็นเป็นโปรแกรม "เด้งออก")
        async function decodePhotoFile(file) {
            if (window.createImageBitmap && file.size > 2.5 * 1024 * 1024) {
                try {
                    const bmp = await createImageBitmap(file, { resizeWidth: PHOTO_MAX, resizeQuality: 'medium' });
                    const c = shrinkToCanvas(bmp, bmp.width, bmp.height);
                    if (bmp.close) bmp.close();
                    return c;
                } catch (e) { /* เบราว์เซอร์ไม่รองรับตัวเลือกย่อขนาด: ใช้วิธีเดิม */ }
            }
            const url = URL.createObjectURL(file);
            try {
                const img = new Image();
                img.src = url;
                if (img.decode) await img.decode(); else await new Promise((ok, no) => { img.onload = ok; img.onerror = no; });
                const c = shrinkToCanvas(img, img.naturalWidth, img.naturalHeight);
                img.src = '';
                return c;
            } finally { URL.revokeObjectURL(url); }
        }

        function markCamPending() { try { localStorage.setItem('omr_cam_pending', String(Date.now())); } catch (e) {} }
        function clearCamPending() { try { localStorage.removeItem('omr_cam_pending'); } catch (e) {} }

        async function handleImageUpload(event) {
            const file = event.target.files[0];
            event.target.value = '';
            clearCamPending();
            if (!file) return;
            showToast('กำลังประมวลผลภาพ...', 'info');
            try {
                const c = await decodePhotoFile(file);
                processPhoto(c);
            } catch (e) {
                console.error(e);
                showToast('เปิดรูปนี้ไม่ได้ ลองใช้ไฟล์ JPG หรือ PNG หรือใช้ปุ่ม "สแกนด้วยกล้องในแอป"', 'error');
            }
        }

        // กลับมาที่หน้านี้ได้โดยไม่รีโหลด (เช่น กดยกเลิกในแอปกล้อง) = ไม่ใช่กรณีหน้าถูกรีโหลด ให้เคลียร์ธง
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(clearCamPending, 2500); });

        // ถ้าหน้าเว็บถูกรีโหลดระหว่างที่เปิดแอปกล้องของมือถือ (เครื่องหน่วยความจำน้อย) แจ้งวิธีแก้ให้ครั้งเดียว
        document.addEventListener('DOMContentLoaded', () => {
            try {
                const t = Number(localStorage.getItem('omr_cam_pending') || 0);
                if (t) {
                    clearCamPending();
                    if (Date.now() - t < 15 * 60 * 1000) {
                        setTimeout(() => showToast('หน้าเว็บถูกรีโหลดตอนเปิดแอปกล้องของมือถือ (หน่วยความจำเครื่องไม่พอ) แนะนำใช้ปุ่ม "สแกนด้วยกล้องในแอป" แทน จะไม่ออกจากหน้านี้', 'warning'), 800);
                    }
                }
            } catch (e) {}
        });

        // นำเข้าเฉลยจากกระดาษคำตอบที่ครูฝนไว้
        function importKeyFromCanvas(canvas) {
            try {
                const { questionResults, alignmentOk } = processOMRImage(canvas, { keyOnly: true });
                if (!alignmentOk) { showToast('จุดมาร์คไม่ครบหรือไม่ตรง ยังไม่ได้เปลี่ยนเฉลย กรุณาถ่ายใหม่ให้เห็นทั้งแผ่น', 'error'); return; }
                const ok = questionResults.filter(r => r.filledIndices.length === 1);
                const blank = questionResults.filter(r => r.filledIndices.length === 0).map(r => r.q);
                const multi = questionResults.filter(r => r.filledIndices.length > 1).map(r => r.q);
                if (!ok.length) { showToast('ไม่พบรอยฝนที่อ่านได้ ยังไม่ได้เปลี่ยนเฉลย', 'warning'); return; }
                let msg = `อ่านเฉลยได้ ${ok.length} จาก ${questionResults.length} ข้อ`;
                if (blank.length) msg += `\nไม่ได้ฝน (คงเฉลยเดิม): ข้อ ${blank.join(', ')}`;
                if (multi.length) msg += `\nฝนเกิน 1 ช่อง (คงเฉลยเดิม): ข้อ ${multi.join(', ')}`;
                if (!confirm(msg + '\n\nนำเข้าเฉลยนี้หรือไม่?')) return;
                ok.forEach(r => { appState.answerKeys[r.q] = r.filledIndices[0]; });
                logEvent('นำเข้าเฉลยจากรูป', `${ok.length} ข้อ ชุด "${appState.examName}"`);
                saveToLocalStorage(false);
                renderAnswerKeyGrid();
                showToast(`นำเข้าเฉลย ${ok.length} ข้อแล้ว กรุณาตรวจทานอีกครั้ง`, 'success');
            } catch (e) {
                console.error(e);
                showToast('นำเข้าเฉลยไม่สำเร็จ: ' + (e.message || e), 'error');
            }
        }
        function handleKeyImage(event) {
            const file = event.target.files[0];
            event.target.value = '';
            if (!file) return;
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => { const c = shrinkToCanvas(img, img.naturalWidth, img.naturalHeight); URL.revokeObjectURL(url); importKeyFromCanvas(c); };
            img.onerror = () => { URL.revokeObjectURL(url); showToast('เปิดรูปนี้ไม่ได้', 'error'); };
            img.src = url;
        }

        // กล้องในหน้าเว็บ: ไม่ต้องสลับไปแอปกล้อง ลดโอกาสที่มือถือปิดหน้าเว็บ
        let _camStream = null;
        // เปิดเฉพาะเลนส์หลัก (1x) ไม่ใช้อัลตราไวด์/เทเลโฟโต/กล้องเสมือนที่สลับเลนส์เอง
        // เพราะเลนส์ไวด์ทำให้ภาพโค้งเพี้ยน ยิ่งกระดาษเอียงยิ่งผิดตำแหน่ง
        async function startMainLensCamera() {
            const size = { width: { ideal: 2560 }, height: { ideal: 1920 } };
            const gum = v => navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign({}, size, v) });
            let stream = await gum({ facingMode: { ideal: 'environment' } });
            try {
                // ต้องได้สิทธิ์กล้องก่อน ชื่ออุปกรณ์ (label) ถึงจะมา
                const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
                const main = devs.filter(d => /back|rear|environment/i.test(d.label) && !/ultra|wide|tele|macro|depth|zoom|dual|triple/i.test(d.label));
                const cur = stream.getVideoTracks()[0].getSettings().deviceId;
                if (main.length && main[0].deviceId !== cur) {
                    stream.getTracks().forEach(t => t.stop());
                    try { stream = await gum({ deviceId: { exact: main[0].deviceId } }); }
                    catch (e) { stream = await gum({ facingMode: { ideal: 'environment' } }); }
                }
            } catch (e) { console.warn('เลือกเลนส์หลักไม่สำเร็จ', e); }
            try { // ล็อกซูม 1x ถ้าอุปกรณ์รองรับ
                const t = stream.getVideoTracks()[0];
                const caps = t.getCapabilities ? t.getCapabilities() : null;
                if (caps && caps.zoom) await t.applyConstraints({ advanced: [{ zoom: Math.max(caps.zoom.min, 1) }] });
            } catch (e) {}
            return stream;
        }
        async function openInAppCamera(onShot = processPhoto) {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                showToast('เปิดกล้องในแอปไม่ได้ (ต้องเปิดผ่าน https) ให้ใช้ปุ่มอัปโหลดรูปภาพแทน', 'warning');
                return;
            }
            try {
                closeInAppCamera();
                _camStream = await startMainLensCamera();
                const box = document.createElement('div');
                box.id = 'cam-overlay';
                box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column';
                box.innerHTML = '<p style="color:#fff;text-align:center;font-size:13px;padding:8px">ให้เห็นกระดาษทั้งแผ่น รวมช่องรหัสมุมขวาบน</p>'
                    + '<div id="cam-stage" style="flex:1;min-height:0;position:relative;overflow:hidden">'
                    + '<video autoplay playsinline muted style="position:absolute;top:50%;left:50%;object-fit:contain"></video></div>'
                    + '<div style="display:flex;gap:12px;padding:16px">'
                    + '<button type="button" id="cam-close" style="padding:14px 20px;border-radius:12px;background:#475569;color:#fff">ปิด</button>'
                    + '<button type="button" id="cam-rotate" style="padding:14px 18px;border-radius:12px;background:#334155;color:#fff" title="หมุนภาพทีละ 90 องศา">⟳ หมุน</button>'
                    + '<button type="button" id="cam-shot" style="flex:1;padding:14px;border-radius:12px;background:#059669;color:#fff;font-weight:700">ถ่าย</button></div>';
                document.body.appendChild(box);
                const video = box.querySelector('video');
                const stage = box.querySelector('#cam-stage');
                video.srcObject = _camStream;
                // หมุนภาพตัวอย่าง (และภาพที่ถ่าย) ทีละ 90° จำค่าไว้ใช้ครั้งต่อไป
                const applyRot = () => {
                    const sw = stage.clientWidth, sh = stage.clientHeight, swap = _camRot % 180 !== 0;
                    video.style.width = (swap ? sh : sw) + 'px';
                    video.style.height = (swap ? sw : sh) + 'px';
                    video.style.transform = 'translate(-50%,-50%) rotate(' + _camRot + 'deg)';
                    box.querySelector('#cam-rotate').textContent = '⟳ หมุน' + (_camRot ? ' (' + _camRot + '°)' : '');
                };
                applyRot();
                window.addEventListener('resize', applyRot);
                box._onResize = applyRot;
                box.querySelector('#cam-rotate').onclick = () => { _camRot = (_camRot + 90) % 360; applyRot(); };
                box.querySelector('#cam-close').onclick = closeInAppCamera;
                box.querySelector('#cam-shot').onclick = () => {
                    if (!video.videoWidth) return;
                    let c = shrinkToCanvas(video, video.videoWidth, video.videoHeight);
                    if (_camRot) c = rotateCanvasBy(c, _camRot);
                    closeInAppCamera();
                    onShot(c);
                };
            } catch (e) {
                closeInAppCamera();
                showToast('เปิดกล้องไม่ได้: ' + (e.message || e.name), 'error');
            }
        }
        function closeInAppCamera() {
            if (_camStream) _camStream.getTracks().forEach(t => t.stop());
            _camStream = null;
            const box = document.getElementById('cam-overlay');
            if (box) { if (box._onResize) window.removeEventListener('resize', box._onResize); box.remove(); }
        }
        let _camRot = 0;

        /**
         * Core OMR Computer Vision Pipeline (Pure HTML5 Canvas):
         * 1. Grayscale & Adaptive Otsu-like Thresholding
         * 2. Corner Fiducial Marker Detection (4 black squares)
         * 3. Homography / Affine Rectification to 794x1123 standard plane
         * 4. Pixel Density Sampling at Student ID & Question Bubble ROIs
         * 5. Scoring & Visual Overlay Rendering
         */
        function rotateCanvasBy(src, deg) {
            const sw = src.width, sh = src.height, swap = deg === 90 || deg === 270;
            const c = document.createElement('canvas');
            c.width = swap ? sh : sw; c.height = swap ? sw : sh;
            const g = c.getContext('2d');
            g.translate(c.width / 2, c.height / 2);
            g.rotate(deg * Math.PI / 180);
            g.drawImage(src, -sw / 2, -sh / 2);
            return c;
        }
        function processOMRImage(img, opts = {}) {
            const workCanvas = document.createElement('canvas');
            const maxDim = 1200;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            workCanvas.width = Math.round(img.width * scale);
            workCanvas.height = Math.round(img.height * scale);
            const wCtx = workCanvas.getContext('2d');
            wCtx.drawImage(img, 0, 0, workCanvas.width, workCanvas.height);

            const imgData = wCtx.getImageData(0, 0, workCanvas.width, workCanvas.height);
            const gray = toGrayscale(imgData);
            const binary = binarizeImage(gray, workCanvas.width, workCanvas.height);

            // Detect 4 corner fiducial markers
            let detectedCorners = findFourCornerMarkers(binary, workCanvas.width, workCanvas.height);

            // ถ่ายแนวนอน/กลับหัว: หามุมไม่เจอ ลองหมุนภาพ 90/270/180 องศา แล้วประมวลผลใหม่ด้วยภาพที่หมุนแล้ว
            if (!detectedCorners && !opts._rot) {
                for (const deg of [90, 270, 180]) {
                    const rw = rotateCanvasBy(workCanvas, deg);
                    const rb = binarizeImage(toGrayscale(rw.getContext('2d').getImageData(0, 0, rw.width, rw.height)), rw.width, rw.height);
                    if (findFourCornerMarkers(rb, rw.width, rw.height)) {
                        showToast('หมุนภาพให้ตรงอัตโนมัติแล้ว (' + deg + '°)', 'info');
                        return processOMRImage(rotateCanvasBy(img, deg), Object.assign({}, opts, { _rot: true }));
                    }
                }
            }

            // Rectify image onto standardized SHEET_W x SHEET_H canvas
            const rectCanvas = document.createElement('canvas');
            rectCanvas.width = SHEET_W;
            rectCanvas.height = SHEET_H;
            const rCtx = rectCanvas.getContext('2d');
            window._lastRect = rectCanvas;
            const _mk = sheetLayout.markers;
            window._idWarp = detectedCorners ? {
                src: img, k: workCanvas.width / img.width,
                h: detectedCorners.h || computeHomography([_mk.tl, _mk.tr, _mk.bl, _mk.br], [detectedCorners.tl, detectedCorners.tr, detectedCorners.bl, detectedCorners.br])
            } : null;

            if (detectedCorners) {
                warpImageUsingCorners(workCanvas, rectCanvas, detectedCorners);
            } else {
                // Fallback direct fit if user uploaded a cropped image without outer margins
                rCtx.drawImage(workCanvas, 0, 0, SHEET_W, SHEET_H);
            }

            // Analyze rectified image for bubbles
            const rectImgData = rCtx.getImageData(0, 0, SHEET_W, SHEET_H);
            const rectGray = toGrayscale(rectImgData);

            // Sanity check: after the warp the 4 markers must sit on their standard positions.
            // If not, the grid is misaligned and answers can't be trusted.
            let alignmentOk = !!detectedCorners;
            if (detectedCorners) {
                let subBad = 0;
                getSheetCoordinates(1).markers.forEach(m => {
                    if (detectedCorners.keys && !detectedCorners.keys.has(m.key)) return; // จุดที่ไม่เจอ (เช่น กระดาษรุ่นเก่า 4 จุด) ไม่นับ
                    const dark = measureBubbleDarkness(rectGray, SHEET_W, SHEET_H, m.x, m.y, m.size * 0.35, 120) >= 0.85;
                    if (!m.main) { if (!dark) subBad++; return; }
                    if (!dark) alignmentOk = false;
                    // จุดหลักต้องมีขอบกระดาษขาวล้อมรอบ ไม่ใช่ก้อนดำอื่นที่เข้าใจผิดว่าเป็นจุด
                    const rIn = m.size * 0.95, rOut = m.size * 1.35;
                    let bright = 0, tot = 0;
                    for (let yy = Math.max(0, Math.floor(m.y - rOut)); yy <= Math.min(SHEET_H - 1, Math.ceil(m.y + rOut)); yy++) {
                        for (let xx = Math.max(0, Math.floor(m.x - rOut)); xx <= Math.min(SHEET_W - 1, Math.ceil(m.x + rOut)); xx++) {
                            const dd = Math.hypot(xx - m.x, yy - m.y);
                            if (dd < rIn || dd > rOut) continue;
                            tot++; if (rectGray[yy * SHEET_W + xx] > 140) bright++;
                        }
                    }
                    if (tot && bright / tot < 0.8) alignmentOk = false;
                });
                if (subBad >= 2) alignmentOk = false;
            }
            const thresholdRatio = Number(document.getElementById('threshold-slider').value) / 100;
            const markMin = Math.max(0.08, thresholdRatio * 0.5);

            const totalQ = getTotalQuestions();
            const coords = getSheetCoordinates(totalQ);

            // A. Read Student ID (5 digits) - threshold follows local paper brightness;
            //    two marks in one column -> '?' (not guessed)
            let readStudentId = '';
            const idCols = [];
            for (let col = 0; col < coords.studentIdBubbles.length; col++) {
                const colB = coords.studentIdBubbles[col];
                const paper = estimatePaperLevel(rectGray, SHEET_W, SHEET_H, colB[0].x - 14, colB[0].y - 12, colB[9].x + 14, colB[9].y + 12);
                const ds = ink_relative(colB.map(b => measureBubbleInk(rectGray, SHEET_W, SHEET_H, b.x, b.y, b.r * 0.72, paper)));
                let top = 0;
                for (let i = 1; i < 10; i++) if (ds[i] > ds[top]) top = i;
                let second = 0;
                for (let i = 0; i < 10; i++) if (i !== top && ds[i] > second) second = ds[i];
                const clear = ds[top] > markMin && !(second > markMin && second > ds[top] * 0.6);
                readStudentId += clear ? String(top) : '?';
                idCols.push({ top, clear, ds, second, ambiguous: second > markMin });
            }
            { const _f = idFormat(); if (_f && _f.prefix && coords.studentIdBubbles.length) readStudentId = _f.prefix + readStudentId; }

            // อ่านวงกลม "ขาดสอบ" (กรรมการคุมสอบฝน): วงนี้ไม่มีตัวเลขข้างใน จึงเทียบกับกระดาษได้ตรงๆ
            let absent = false;
            if (sheetLayout.absent) {
                const _A = sheetLayout.absent;
                const _pap = estimatePaperLevel(rectGray, SHEET_W, SHEET_H, _A.x - 16, _A.y - 16, _A.x + 16, _A.y + 16);
                absent = measureBubbleInk(rectGray, SHEET_W, SHEET_H, _A.x, _A.y, _A.r * 0.72, _pap) > 0.4;
            }
            let cancelled = false;
            if (sheetLayout.cancel) {
                const _C = sheetLayout.cancel;
                const _pc = estimatePaperLevel(rectGray, SHEET_W, SHEET_H, _C.x - 16, _C.y - 16, _C.x + 16, _C.y + 16);
                cancelled = measureBubbleInk(rectGray, SHEET_W, SHEET_H, _C.x, _C.y, _C.r * 0.72, _pc) > 0.4;
            }

            // B. Read Question Answers & Grade
            let correctCount = 0;
            let wrongCount = 0;
            let invalidCount = 0;
            const questionResults = [];

            for (let q = 1; q <= totalQ; q++) {
                const bubbles = coords.questionBubbles[q];
                const filledIndices = [];

                // Paper brightness of this row -> mark threshold follows lighting / shadows
                const paper = estimatePaperLevel(rectGray, SHEET_W, SHEET_H, bubbles[0].x - 14, bubbles[0].y - 11, bubbles[bubbles.length - 1].x + 14, bubbles[bubbles.length - 1].y + 11);
                const darks = ink_relative(bubbles.map(b => measureBubbleInk(rectGray, SHEET_W, SHEET_H, b.x, b.y, b.r * 0.72, paper)));
                const rowMax = Math.max(...darks);

                darks.forEach((darkness, idx) => {
                    // must pass the slider threshold AND be a real mark relative to the row's darkest bubble
                    // (a light smudge/erasure next to a solid mark is not counted as a second answer)
                    if (darkness >= markMin && darkness >= rowMax * 0.5) {
                        filledIndices.push(idx);
                    }
                });

                const correctAns = appState.answerKeys[q] ?? 0;
                let status = 'invalid'; // 'correct', 'wrong', 'invalid'
                let selectedAns = null;

                if (filledIndices.length === 1) {
                    selectedAns = filledIndices[0];
                    if (selectedAns === correctAns) {
                        status = 'correct';
                        correctCount++;
                    } else {
                        status = 'wrong';
                        wrongCount++;
                    }
                } else {
                    invalidCount++;
                }

                questionResults.push({
                    q,
                    selectedAns,
                    filledIndices,
                    correctAns,
                    status
                });
            }

            if (opts.keyOnly) return { questionResults, alignmentOk };

            // C. Calculate Subject Scores
            let totalScore = 0;
            const subjectScores = appState.subjects.map(sub => {
                let subCorrect = 0;
                const subTotalQ = Math.max(0, sub.end - sub.start + 1);
                const subMaxScore = Number((subTotalQ * sub.pointsPerQ).toFixed(2));

                for (let q = sub.start; q <= sub.end; q++) {
                    const res = questionResults.find(r => r.q === q);
                    if (res && res.status === 'correct') {
                        subCorrect++;
                    }
                }
                const earned = Number((subCorrect * sub.pointsPerQ).toFixed(2));
                totalScore += earned;

                return {
                    id: sub.id,
                    name: sub.name,
                    correct: subCorrect,
                    totalQ: subTotalQ,
                    score: earned,
                    maxScore: subMaxScore
                };
            });

            totalScore = Number(totalScore.toFixed(2));

            // D. Draw Visual Overlay onto Scanner Result Canvas
            const outCanvas = document.getElementById('scanner-result-canvas');
            outCanvas.width = SHEET_W;
            outCanvas.height = SHEET_H;
            const oCtx = outCanvas.getContext('2d');
            oCtx.drawImage(rectCanvas, 0, 0);

            // Draw Corner Detection Guides
            oCtx.strokeStyle = '#10b981';
            oCtx.lineWidth = 3;
            coords.markers.forEach(m => {
                if (detectedCorners && detectedCorners.keys && !detectedCorners.keys.has(m.key)) return;
                oCtx.strokeRect(m.x - m.size / 2 - 4, m.y - m.size / 2 - 4, m.size + 8, m.size + 8);
            });

            // วงรอบตัวเลขรหัสที่อ่านได้ (เขียว) / คอลัมน์ที่อ่านไม่ชัด (แดงประ) และวง "ขาดสอบ" ถ้าถูกฝน
            idCols.forEach((ic, col) => {
                const colB = coords.studentIdBubbles[col];
                if (ic.clear) {
                    const b = colB[ic.top];
                    oCtx.strokeStyle = '#10b981'; oCtx.lineWidth = 3;
                    oCtx.beginPath(); oCtx.arc(b.x, b.y, b.r + 3.5, 0, Math.PI * 2); oCtx.stroke();
                } else {
                    oCtx.strokeStyle = '#ef4444'; oCtx.lineWidth = 2; oCtx.setLineDash([4, 3]);
                    oCtx.strokeRect(colB[0].x - 11, colB[0].y - 10, 22, colB[9].y - colB[0].y + 20);
                    oCtx.setLineDash([]);
                }
            });
            if (absent && sheetLayout.absent) {
                oCtx.strokeStyle = '#ef4444'; oCtx.lineWidth = 3;
                oCtx.beginPath(); oCtx.arc(sheetLayout.absent.x, sheetLayout.absent.y, sheetLayout.absent.r + 4, 0, Math.PI * 2); oCtx.stroke();
            }

            // Draw Question Grading Overlays
            questionResults.forEach(res => {
                const bubbles = coords.questionBubbles[res.q];
                if (res.status === 'correct') {
                    const b = bubbles[res.correctAns];
                    oCtx.strokeStyle = '#10b981'; // Emerald Green
                    oCtx.lineWidth = 3;
                    oCtx.beginPath();
                    oCtx.arc(b.x, b.y, b.r + 3, 0, Math.PI * 2);
                    oCtx.stroke();
                } else if (res.status === 'wrong') {
                    // Red circle on wrong choice
                    const wrongB = bubbles[res.selectedAns];
                    oCtx.strokeStyle = '#ef4444'; // Rose Red
                    oCtx.lineWidth = 3;
                    oCtx.beginPath();
                    oCtx.arc(wrongB.x, wrongB.y, wrongB.r + 3, 0, Math.PI * 2);
                    oCtx.stroke();

                    // Green hint ring on actual correct answer
                    const rightB = bubbles[res.correctAns];
                    oCtx.strokeStyle = '#10b981';
                    oCtx.lineWidth = 2;
                    oCtx.setLineDash([3, 2]);
                    oCtx.beginPath();
                    oCtx.arc(rightB.x, rightB.y, rightB.r + 2, 0, Math.PI * 2);
                    oCtx.stroke();
                    oCtx.setLineDash([]);
                } else {
                    // Yellow highlight across the row for blank/double filled
                    const firstB = bubbles[0];
                    const lastB = bubbles[bubbles.length - 1];
                    oCtx.strokeStyle = '#f59e0b';
                    oCtx.lineWidth = 2;
                    oCtx.strokeRect(firstB.x - 12, firstB.y - 11, (lastB.x - firstB.x) + 24, 22);
                }
            });

            // Show Result Canvas & Update Right Panel
            document.getElementById('scanner-placeholder').classList.add('hidden');
            outCanvas.classList.remove('hidden');
            renderIdScanViz(rectCanvas, coords, idCols, readStudentId);

            const statusBadge = document.getElementById('scan-status-badge');
            if (detectedCorners && alignmentOk) {
                const _f = detectedCorners.found || { main: 4, sub: 0 }, _e = detectedCorners.expected || { main: 4, sub: 0 };
                statusBadge.textContent = `พบจุดมาร์ก หลัก ${_f.main}/${_e.main} ย่อย ${_f.sub}/${_e.sub} ดัดภาพแล้ว`;
                statusBadge.className = 'text-xs bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-full font-semibold';
            } else if (detectedCorners) {
                statusBadge.textContent = 'ดัดภาพแล้วแต่จุดมาร์คไม่ตรงตำแหน่ง: ผลอาจคลาดเคลื่อน ควรถ่ายใหม่';
                statusBadge.className = 'text-xs bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full font-semibold';
            } else {
                statusBadge.textContent = 'ไม่พบจุดมาร์คครบ 4 มุม: ผลอาจคลาดเคลื่อน ควรถ่ายใหม่';
                statusBadge.className = 'text-xs bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full font-semibold';
            }
            window._confirmLowConfidence = false;

            document.getElementById('scanned-student-id').value = readStudentId;
            updateScannedStudentMatch(readStudentId);
            window._idEditedByUser = false;
            readIdFromRegion();
            document.getElementById('scanned-total-score').textContent = totalScore;
            document.getElementById('stat-correct-count').textContent = correctCount;
            document.getElementById('stat-wrong-count').textContent = wrongCount;
            document.getElementById('stat-invalid-count').textContent = invalidCount;

            // Render Subject Breakdown Cards
            const subContainer = document.getElementById('scanned-subjects-breakdown');
            subContainer.innerHTML = '';
            subjectScores.forEach(s => {
                const pct = s.maxScore > 0 ? Math.round((s.score / s.maxScore) * 100) : 0;
                subContainer.innerHTML += `
                    <div class="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1.5">
                        <div class="flex justify-between items-center text-xs">
                            <span class="font-bold text-slate-800">${escHtml(s.name)}</span>
                            <span class="font-bold text-indigo-600">${s.score} / ${s.maxScore} คะแนน</span>
                        </div>
                        <div class="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                            <div class="bg-indigo-600 h-2 rounded-full transition-all duration-500" style="width: ${pct}%"></div>
                        </div>
                        <div class="flex justify-between text-[11px] text-slate-500">
                            <span>ถูก ${s.correct} จาก ${s.totalQ} ข้อ</span>
                            <span>${pct}%</span>
                        </div>
                    </div>
                `;
            });

            currentScanData = {
                studentId: readStudentId,
                totalScore,
                maxScore: getTotalMaxScore(),
                correctCount,
                wrongCount,
                invalidCount,
                subjectScores,
                timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
                lowConfidence: !alignmentOk,
                absent: absent,
                cancelled: cancelled
            };
            showAbsentBar(!!absent);
            if (absent) showToast('พบการฝน "ขาดสอบ" บนกระดาษนี้ กดปุ่ม "บันทึกขาดสอบ" หรือเลือกตรวจตามปกติ', 'warning');
            else if (cancelled) showToast('พบการฝน "ยกเลิกกระดาษคำตอบ" บนกระดาษนี้ ตรวจดูก่อนบันทึก (ผลจะถูกติดป้ายยกเลิก)', 'warning');

            document.getElementById('btn-save-scan').disabled = false;
            { const nb = document.getElementById('next-scan-bar'); if (nb) nb.classList.add('hidden'); }
        }

        // ภาพซูมตารางรหัสนักเรียนจากกระดาษที่ดัดแล้ว พร้อมวงที่ระบบอ่านได้ และตัวเลขที่อ่านต่อคอลัมน์
        function renderIdScanViz(src, coords, idCols, readId) {
            const wrap = document.getElementById('id-scan-viz-wrap');
            if (!wrap) return;
            const cols = coords.studentIdBubbles;
            if (!cols.length || !idCols.length) { wrap.classList.add('hidden'); return; }
            const x0 = Math.max(0, cols[0][0].x - 22), x1 = Math.min(SHEET_W, cols[cols.length - 1][0].x + 22);
            const y0 = Math.max(0, cols[0][0].y - 14), y1 = Math.min(SHEET_H, cols[0][9].y + 14);
            const s = Math.min(2.6, 300 / (x1 - x0));
            const cv = document.getElementById('id-scan-viz');
            cv.width = Math.round((x1 - x0) * s); cv.height = Math.round((y1 - y0) * s);
            const g = cv.getContext('2d');
            g.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, cv.width, cv.height);
            idCols.forEach((ic, col) => {
                const colB = cols[col];
                if (ic.clear) {
                    const b = colB[ic.top];
                    g.strokeStyle = '#10b981'; g.lineWidth = 3;
                    g.beginPath(); g.arc((b.x - x0) * s, (b.y - y0) * s, (b.r + 3) * s, 0, Math.PI * 2); g.stroke();
                } else {
                    g.strokeStyle = '#ef4444'; g.lineWidth = 2; g.setLineDash([5, 3]);
                    g.strokeRect((colB[0].x - 11 - x0) * s, (colB[0].y - 10 - y0) * s, 22 * s, (colB[9].y - colB[0].y + 20) * s);
                    g.setLineDash([]);
                    // ถ้ามีสองวงเข้มพอ ๆ กัน ทำเครื่องหมายทั้งคู่
                    if (ic.ambiguous) {
                        const order = ic.ds.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 2);
                        order.forEach(([v, i]) => { const b = colB[i]; g.beginPath(); g.arc((b.x - x0) * s, (b.y - y0) * s, (b.r + 3) * s, 0, Math.PI * 2); g.stroke(); });
                    }
                }
            });
            const f = idFormat();
            const pre = f && f.prefix && readId.startsWith(f.prefix) ? f.prefix : '';
            const digits = readId.slice(pre.length).split('');
            document.getElementById('id-scan-viz-text').innerHTML =
                (pre ? `<span class="text-slate-500 mr-1">${escHtml(pre)}</span>` : '') +
                digits.map(d => d === '?'
                    ? '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">?</span>'
                    : `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">${escHtml(d)}</span>`).join('');
            wrap.classList.remove('hidden');
        }

        function updateScannedStudentMatch(studentId) {
            const matchBox = document.getElementById('scanned-student-match-box');
            const quickPick = document.getElementById('scanned-student-quick-pick');
            const stu = findStudentById(studentId);

            if (stu && !inSet(stu, appState.activeSetId)) {
                matchBox.className = 'mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800';
                matchBox.textContent = `${stu.name} ไม่ได้อยู่ในชุดข้อสอบนี้ บันทึกคะแนนไม่ได้`;
                if (quickPick) quickPick.value = '';
            } else if (stu) {
                matchBox.className = 'mt-2.5 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs flex items-center justify-between text-emerald-900';
                matchBox.innerHTML = `
                    <div class="flex items-center gap-2 font-semibold">
                        <i data-lucide="user-check" class="w-4 h-4 text-emerald-600 shrink-0"></i>
                        <span>${escHtml(stu.name)}</span>
                    </div>
                    <span class="bg-white border border-emerald-200 text-emerald-700 px-2 py-0.5 rounded-lg font-medium">${escHtml(stu.room || '-')}</span>
                `;
                if (quickPick) quickPick.value = stu.id;
            } else {
                matchBox.className = 'mt-2.5 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs flex items-center gap-2 text-amber-800';
                matchBox.innerHTML = `
                    <i data-lucide="alert-circle" class="w-4 h-4 text-amber-600 shrink-0"></i>
                    <span>ไม่พบรหัสนี้ในรายชื่อนักเรียน (สามารถเลือกจากรายการหรือพิมพ์แก้ไขได้)</span>
                `;
                if (quickPick) quickPick.value = '';
            }
            lucide.createIcons();
        }

        function pickScannedStudentFromList(selectedId) {
            if (!selectedId) return;
            document.getElementById('scanned-student-id').value = selectedId;
            window._idEditedByUser = true;
            updateScannedStudentMatch(selectedId);
            hideStudentSuggest();
            const sb = document.getElementById('scanned-student-search'); if (sb) sb.value = '';
        }

        function hideStudentSuggest() {
            const box = document.getElementById('student-suggest');
            if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
        }

        // ค้นหานักเรียนจากชื่อ หรือรหัสบางส่วน (ต้นรหัส/ท้ายรหัส/ตรงกลาง; "?" แทนตัวที่อ่านไม่ออก)
        function searchScannedStudents(raw, fromIdField) {
            const box = document.getElementById('student-suggest');
            if (!box) return;
            const q = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
            if (!q || (fromIdField && findStudentById(q))) { hideStudentSuggest(); return; }
            const pat = q.replace(/[.*+^${}()|[\]\\]/g, '\\$&').replace(/\?/g, '.');
            let reEnd, reStart, reAny;
            try { reEnd = new RegExp(pat + '$'); reStart = new RegExp('^' + pat); reAny = new RegExp(pat); } catch (e) { hideStudentSuggest(); return; }
            const rank = s => {
                const id = String(s.id).toLowerCase(), nm = String(s.name || '').toLowerCase().replace(/\s+/g, '');
                if (id === q) return 0;
                if (reEnd.test(id)) return 1;
                if (reStart.test(id)) return 2;
                if (reAny.test(id)) return 3;
                if (!fromIdField || !/\?/.test(q)) { if (nm.startsWith(q)) return 4; if (nm.includes(q)) return 5; }
                return 9;
            };
            const cand = scanCandidateStudents();
            const list = cand.list.map(s => ({ s, k: rank(s) })).filter(x => x.k < 9)
                .sort((a, b) => a.k - b.k || String(a.s.id).localeCompare(String(b.s.id))).slice(0, 8);
            if (!list.length) {
                const hiddenHit = cand.hidden && (appState.students || []).some(s => cand.st.other.has(normalizeStudentId(s.id)) && rank(s) < 9);
                box.innerHTML = '<div class="px-3 py-2 text-xs text-slate-400">ไม่พบรายชื่อที่ตรงกับ "' + escHtml(raw) + '"' +
                    (hiddenHit ? ' (มีคนที่ตรวจชุดอื่นแล้วตรงกัน ติ๊กปิด "ซ่อนคนที่ตรวจชุดอื่น" เพื่อดู)' : '') + '</div>';
            } else {
                box.innerHTML = list.map(x => `<button type="button" data-id="${escHtml(x.s.id)}" onmousedown="event.preventDefault()" onclick="pickScannedStudentFromList(this.dataset.id)"
                    class="w-full text-left px-3 py-2 hover:bg-indigo-50 flex items-center justify-between gap-2">
                    <span class="min-w-0"><span class="font-mono font-semibold text-slate-900 text-sm">${escHtml(x.s.id)}</span>
                    <span class="text-xs text-slate-600 ml-2">${escHtml(x.s.name)}</span>${cand.st.here.has(normalizeStudentId(x.s.id)) ? '<span class="ml-2 text-[10px] text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5">ตรวจแล้ว</span>' : ''}</span>
                    <span class="text-[11px] text-slate-500 shrink-0">${escHtml(x.s.room || '-')}</span></button>`).join('');
            }
            box.classList.remove('hidden');
        }

        // Convert RGBA ImageData to Grayscale Uint8Array
        function toGrayscale(imgData) {
            const data = imgData.data;
            const gray = new Uint8Array(data.length / 4);
            for (let i = 0, j = 0; i < data.length; i += 4, j++) {
                gray[j] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
            }
            return gray;
        }

        // Adaptive global threshold using mean brightness
        function binarizeImage(gray, w, h) {
            let sum = 0;
            for (let i = 0; i < gray.length; i += 4) sum += gray[i];
            const mean = sum / (gray.length / 4);
            const thresh = Math.min(180, Math.max(70, mean * 0.68));

            const bin = new Uint8Array(gray.length);
            for (let i = 0; i < gray.length; i++) {
                bin[i] = gray[i] < thresh ? 1 : 0; // 1 = dark ink, 0 = white paper
            }
            return bin;
        }

        // Locate the 4 black square fiducial markers (connected-component based:
        // works for any marker size, tilt and perspective)
        function findFourCornerMarkers(bin, w, h) {
            // รอบแรก: หาใกล้ตำแหน่งที่คาดไว้ตามค่าตั้งต้น/ตำแหน่งกระดาษที่ตั้งในแอป (แม่นและไม่หลงจุดอื่น)
            // รอบสอง: ถ้าไม่เจอ ขยายค้นหาเกือบครึ่งหน้า (กระดาษที่พิมพ์ด้วยตำแหน่งอื่น หรือถ่ายห่าง)
            const near = findFourCornerMarkersIn(bin, w, h, 'near');
            const total = r => r.found.main + r.found.sub;
            // ถ้าเจอจุดเสริม (จุดกลาง/จุดย่อย) ครบตามแบบ แสดงว่าจับถูกชุดแล้ว
            if (near && total(near) >= near.expected.main + near.expected.sub) return near;
            const wide = findFourCornerMarkersIn(bin, w, h, 'wide');
            if (!near || !wide) return near || wide;
            const sc = r => total(r) - 0.5 * r.rms;
            return sc(wide) > sc(near) ? wide : near;
        }
        function findFourCornerMarkersIn(bin, w, h, mode) {
            const mk = sheetLayout.markers;
            const xf = getContentXf();
            const regs = [mk.tl, mk.tr, mk.bl, mk.br].map((m, i) => {
                const left = i % 2 === 0, top = i < 2;
                if (mode === 'wide') {
                    return {
                        x0: left ? 0 : Math.floor(0.4 * w), x1: left ? Math.ceil(0.6 * w) : w,
                        y0: top ? 0 : Math.floor(0.45 * h), y1: top ? Math.ceil(0.55 * h) : h,
                        cx: (m.x * xf.s + xf.x) / SHEET_W * w, cy: (m.y * xf.s + xf.y) / SHEET_H * h
                    };
                }
                const ex = (m.x * xf.s + xf.x) / SHEET_W, ey = (m.y * xf.s + xf.y) / SHEET_H;
                return {
                    x0: Math.max(0, Math.floor((ex - 0.30) * w)), x1: Math.min(w, Math.ceil((ex + 0.30) * w)),
                    y0: Math.max(0, Math.floor((ey - 0.25) * h)), y1: Math.min(h, Math.ceil((ey + 0.25) * h)),
                    cx: ex * w, cy: ey * h
                };
            });
            const labels = new Uint8Array(w * h);
            const stack = new Int32Array(w * h);
            const expSide = sheetLayout.markers.size / SHEET_W * w;
            const minSide = Math.max(6, expSide * 0.2);
            const maxSide = expSide * 2.2;
            const found = [];

            for (const reg of regs) {
                const cands = [];
                for (let y = reg.y0; y < reg.y1; y++) {
                    for (let x = reg.x0; x < reg.x1; x++) {
                        const idx = y * w + x;
                        if (bin[idx] !== 1 || labels[idx]) continue;

                        let sp = 0, cnt = 0, sx = 0, sy = 0;
                        let minx = x, maxx = x, miny = y, maxy = y;
                        stack[sp++] = idx;
                        labels[idx] = 1;
                        while (sp > 0) {
                            const cur = stack[--sp];
                            const cy = (cur / w) | 0, cx = cur - cy * w;
                            cnt++; sx += cx; sy += cy;
                            if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
                            if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
                            if (cx > 0 && bin[cur - 1] === 1 && !labels[cur - 1]) { labels[cur - 1] = 1; stack[sp++] = cur - 1; }
                            if (cx < w - 1 && bin[cur + 1] === 1 && !labels[cur + 1]) { labels[cur + 1] = 1; stack[sp++] = cur + 1; }
                            if (cy > 0 && bin[cur - w] === 1 && !labels[cur - w]) { labels[cur - w] = 1; stack[sp++] = cur - w; }
                            if (cy < h - 1 && bin[cur + w] === 1 && !labels[cur + w]) { labels[cur + w] = 1; stack[sp++] = cur + w; }
                        }

                        const bw = maxx - minx + 1, bh = maxy - miny + 1;
                        if (minx <= 1 || miny <= 1 || maxx >= w - 2 || maxy >= h - 2) continue; // touches photo edge: not a marker
                        if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;
                        const aspect = bw / bh;
                        if (aspect < 0.6 || aspect > 1.67) continue;
                        if (cnt / (bw * bh) < 0.6) continue; // must be a solid square, not text/ring
                        // A real marker is isolated: the ring of pixels around it must be (almost) all paper.
                        // This rejects dark blobs inside artwork (logos, cartoon hair, banners) that look square.
                        {
                            const side = Math.max(bw, bh);
                            const mg = Math.max(3, Math.round(side * 0.5));
                            const ex0 = Math.max(0, minx - mg), ex1 = Math.min(w - 1, maxx + mg);
                            const ey0 = Math.max(0, miny - mg), ey1 = Math.min(h - 1, maxy + mg);
                            let ones = 0, tot = 0;
                            for (let yy = ey0; yy <= ey1; yy++) {
                                for (let xx = ex0; xx <= ex1; xx++) {
                                    if (xx >= minx && xx <= maxx && yy >= miny && yy <= maxy) continue;
                                    tot++;
                                    if (bin[yy * w + xx] === 1) ones++;
                                }
                            }
                            if (tot && ones / tot > 0.06) continue;
                        }
                        const mx = sx / cnt, my = sy / cnt;
                        cands.push({ x: mx, y: my, side: (bw + bh) / 2, dist: Math.hypot(mx - reg.cx, my - reg.cy) });
                    }
                }
                if (!cands.length) return null;
                cands.sort((a, b) => a.dist - b.dist);
                found.push(cands.slice(0, mode === 'wide' ? 14 : 8));
            }

            // Choose the 4-marker combination that best matches the sheet's geometry:
            // marker size must match (size / spacing) of the layout, and the shape must look like the sheet.
            const M = sheetLayout.markers;
            const expW = ((M.tr.x - M.tl.x) + (M.br.x - M.bl.x)) / 2;
            const expH = ((M.bl.y - M.tl.y) + (M.br.y - M.tr.y)) / 2;
            const diag = Math.hypot(w, h);
            let bestCombo = null, bestScore = Infinity;
            for (const a of found[0]) for (const b of found[1]) for (const c of found[2]) for (const d of found[3]) {
                const obsW = (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(d.x - c.x, d.y - c.y)) / 2;
                const obsH = (Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(d.x - b.x, d.y - b.y)) / 2;
                if (!(a.x < b.x && c.x < d.x && a.y < c.y && b.y < d.y)) continue;
                const aspect = (obsW / obsH) / (expW / expH);
                if (aspect < 0.65 || aspect > 1.55) continue;
                const expSideObs = M.size * (obsW / expW);
                let sizeErr = 0, ok = true;
                for (const q of [a, b, c, d]) {
                    const r = q.side / expSideObs;
                    if (r < 0.55 || r > 1.8) { ok = false; break; }
                    sizeErr += Math.abs(Math.log(r));
                }
                if (!ok) continue;
                // prefer the outermost valid markers (larger quad) so mid-sheet markers are not mistaken for corners
                const area = Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / 2
                           + Math.abs((d.x - a.x) * (c.y - a.y) - (c.x - a.x) * (d.y - a.y)) / 2;
                const len = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
                // opposite sides of a sheet stay nearly equal; a stray blob from the banner art breaks that
                const skew = Math.abs(Math.log(len(a, b) / len(c, d))) + Math.abs(Math.log(len(a, c) / len(b, d)));
                const score = -area / (w * h) + 0.3 * skew + 0.2 * Math.abs(Math.log(aspect)); // size only gates validity (perspective makes near markers bigger)
                if (score < bestScore) { bestScore = score; bestCombo = [a, b, c, d]; }
            }
            if (!bestCombo) return null;
            return finishMarkerFit(bin, w, h, bestCombo);
        }

        // หาจุดสี่เหลี่ยมทึบที่อยู่โดดเดี่ยวในหน้าต่างที่กำหนด (ใช้หาจุดกลาง/จุดย่อยรอบตำแหน่งที่ทำนายไว้)
        function squareCandidatesInWindow(bin, w, h, labels, stack, x0, y0, x1, y1, minSide, maxSide) {
            const out = [];
            x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
            x1 = Math.min(w, Math.ceil(x1)); y1 = Math.min(h, Math.ceil(y1));
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const idx = y * w + x;
                    if (bin[idx] !== 1 || labels[idx]) continue;
                    let sp = 0, cnt = 0, sx = 0, sy = 0, minx = x, maxx = x, miny = y, maxy = y;
                    stack[sp++] = idx; labels[idx] = 1;
                    while (sp > 0) {
                        const cur = stack[--sp];
                        const cy = (cur / w) | 0, cx = cur - cy * w;
                        cnt++; sx += cx; sy += cy;
                        if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
                        if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
                        if (cx > 0 && bin[cur - 1] === 1 && !labels[cur - 1]) { labels[cur - 1] = 1; stack[sp++] = cur - 1; }
                        if (cx < w - 1 && bin[cur + 1] === 1 && !labels[cur + 1]) { labels[cur + 1] = 1; stack[sp++] = cur + 1; }
                        if (cy > 0 && bin[cur - w] === 1 && !labels[cur - w]) { labels[cur - w] = 1; stack[sp++] = cur - w; }
                        if (cy < h - 1 && bin[cur + w] === 1 && !labels[cur + w]) { labels[cur + w] = 1; stack[sp++] = cur + w; }
                    }
                    const bw = maxx - minx + 1, bh = maxy - miny + 1;
                    if (minx <= 1 || miny <= 1 || maxx >= w - 2 || maxy >= h - 2) continue;
                    if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;
                    const aspect = bw / bh;
                    if (aspect < 0.6 || aspect > 1.67) continue;
                    if (cnt / (bw * bh) < 0.6) continue;
                    const side = Math.max(bw, bh);
                    const mg = Math.max(3, Math.round(side * 0.5));
                    const ex0 = Math.max(0, minx - mg), ex1 = Math.min(w - 1, maxx + mg);
                    const ey0 = Math.max(0, miny - mg), ey1 = Math.min(h - 1, maxy + mg);
                    let ones = 0, tot = 0;
                    for (let yy = ey0; yy <= ey1; yy++) for (let xx = ex0; xx <= ex1; xx++) {
                        if (xx >= minx && xx <= maxx && yy >= miny && yy <= maxy) continue;
                        tot++; if (bin[yy * w + xx] === 1) ones++;
                    }
                    if (tot && ones / tot > 0.08) continue;
                    out.push({ x: sx / cnt, y: sy / cnt, side: (bw + bh) / 2 });
                }
            }
            return out;
        }

        // ได้ 4 มุมแล้ว: ทำนายตำแหน่งจุดกลาง (ml/mr) และจุดย่อย แล้วหาจุดจริงในภาพ
        // จากนั้น fit homography ด้วยทุกจุดที่เจอ (ตัดจุดที่ผิดตำแหน่งทิ้ง) ได้ภาพที่ตรงทั้งแผ่น แม้กระดาษโค้งเล็กน้อย
        function finishMarkerFit(bin, w, h, combo) {
            const M = sheetLayout.markers;
            const [a, b, c, d] = combo;
            const corners = [['tl', M.tl, a], ['tr', M.tr, b], ['bl', M.bl, c], ['br', M.br, d]];
            const pairs = corners.map(([key, from, to]) => ({ key, from, to: { x: to.x, y: to.y }, main: true }));
            const h0 = computeHomography([M.tl, M.tr, M.bl, M.br], [a, b, c, d]);
            const specs = allMarkerSpecs(M).slice(4);
            const result = {
                tl: a, tr: b, bl: c, br: d, h: h0, pairs, keys: new Set(['tl', 'tr', 'bl', 'br']),
                expected: { main: 4 + (M.ml ? 1 : 0) + (M.mr ? 1 : 0), sub: (M.sub || []).length },
                found: { main: 4, sub: 0 }, rms: 0
            };
            if (!h0 || !specs.length) return result;
            const obsW = (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(d.x - c.x, d.y - c.y)) / 2;
            const expW = ((M.tr.x - M.tl.x) + (M.br.x - M.bl.x)) / 2;
            const k = obsW / expW; // พิกเซลภาพถ่าย ต่อ 1 หน่วยกระดาษ
            const labels = new Uint8Array(w * h), stack = new Int32Array(w * h);
            specs.forEach(s => {
                const pr = applyH(h0, s.x, s.y);
                const side = s.size * k, r = Math.max(side * 2.4, 10);
                const cands = squareCandidatesInWindow(bin, w, h, labels, stack, pr.x - r, pr.y - r, pr.x + r, pr.y + r, Math.max(4, side * 0.5), side * 1.9);
                let best = null, bd = Infinity;
                cands.forEach(q => { const dd = Math.hypot(q.x - pr.x, q.y - pr.y); if (dd < bd) { bd = dd; best = q; } });
                if (best && bd <= r) { pairs.push({ key: s.key, from: { x: s.x, y: s.y }, to: { x: best.x, y: best.y }, main: s.main }); }
            });
            // fit ด้วยทุกจุด ตัดจุดเสริมที่คลาดเกินเกณฑ์ทีละจุดจนเหลือชุดที่สอดคล้องกัน (4 มุมไม่ถูกตัด)
            const subSide = (M.subSize || M.size * 0.6) * k;
            const thr = Math.max(3, subSide * 0.45);
            const isCorner = p => p.key === 'tl' || p.key === 'tr' || p.key === 'bl' || p.key === 'br';
            let use = pairs.slice(), hh = null;
            for (let it = 0; it < 12; it++) {
                hh = fitHomography(use.map(p => p.from), use.map(p => p.to));
                if (!hh) break;
                let worst = -1, wr = 0;
                use.forEach((p, i) => {
                    const q = applyH(hh, p.from.x, p.from.y);
                    p.err = Math.hypot(q.x - p.to.x, q.y - p.to.y);
                    if (!isCorner(p) && p.err > wr) { wr = p.err; worst = i; }
                });
                if (worst >= 0 && wr > thr) { use.splice(worst, 1); continue; }
                break;
            }
            if (!hh) return result;
            result.h = hh;
            result.pairs = use;
            result.keys = new Set(use.map(p => p.key));
            result.found = { main: use.filter(p => p.main).length, sub: use.filter(p => !p.main).length };
            result.rms = Math.sqrt(use.reduce((s, p) => s + (p.err || 0) * (p.err || 0), 0) / use.length) / k; // หน่วยกระดาษ
            return result;
        }

        // Paper brightness near a region (90th percentile of gray) so the mark threshold follows the lighting
        function estimatePaperLevel(gray, w, h, x0, y0, x1, y1) {
            const hist = new Uint32Array(256);
            let n = 0;
            for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1)); y++) {
                for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.ceil(x1)); x++) {
                    hist[gray[y * w + x]]++; n++;
                }
            }
            if (!n) return 235;
            let acc = 0;
            const target = n * 0.9;
            for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return Math.max(v, 110); }
            return 235;
        }

        // วัด "ปริมาณหมึก/ดินสอ" ในวงกลมแบบต่อเนื่อง 0..1 เทียบกับระดับกระดาษ
        // พิกเซลที่เข้มกว่ากระดาษเล็กน้อยก็นับบางส่วน ทำให้รอยฝนจางยังได้ค่า
        // เข้มถึง 50% ของกระดาษ = 1.0, จางกว่ากระดาษ ~6% ลงไป = 0
        function measureBubbleInk(gray, w, h, cx, cy, radius, paper) {
            const hi = paper * 0.94, lo = paper * 0.50;
            let sum = 0, total = 0;
            const rSq = radius * radius;
            const xMin = Math.max(0, Math.floor(cx - radius)), xMax = Math.min(w - 1, Math.ceil(cx + radius));
            const yMin = Math.max(0, Math.floor(cy - radius)), yMax = Math.min(h - 1, Math.ceil(cy + radius));
            for (let y = yMin; y <= yMax; y++) {
                for (let x = xMin; x <= xMax; x++) {
                    const dx = x - cx, dy = y - cy;
                    if (dx * dx + dy * dy <= rSq) {
                        total++;
                        const g = gray[y * w + x];
                        if (g < hi) sum += (g <= lo) ? 1 : (hi - g) / (hi - lo);
                    }
                }
            }
            return total > 0 ? sum / total : 0;
        }

        // ลบค่าพื้นฐานของแถว (วงที่ว่าง) ออก เพื่อตัดผลของเงา/ลายกระดาษ/ขอบวงพิมพ์
        function ink_relative(vals) {
            const s = vals.slice().sort((a, b) => a - b);
            const base = s[Math.floor((s.length - 1) / 2)];
            return vals.map(v => Math.max(0, v - base));
        }

        // Sample darkness inside circular bubble ROI
        function measureBubbleDarkness(gray, w, h, cx, cy, radius, darkThr = 145) {
            let darkPixels = 0;
            let totalPixels = 0;
            const rSq = radius * radius;
            const xMin = Math.max(0, Math.floor(cx - radius));
            const xMax = Math.min(w - 1, Math.ceil(cx + radius));
            const yMin = Math.max(0, Math.floor(cy - radius));
            const yMax = Math.min(h - 1, Math.ceil(cy + radius));

            for (let y = yMin; y <= yMax; y++) {
                for (let x = xMin; x <= xMax; x++) {
                    const dx = x - cx;
                    const dy = y - cy;
                    if (dx * dx + dy * dy <= rSq) {
                        totalPixels++;
                        // Pixels darker than 145 are considered pencil/pen marks
                        if (gray[y * w + x] < darkThr) {
                            darkPixels++;
                        }
                    }
                }
            }
            return totalPixels > 0 ? darkPixels / totalPixels : 0;
        }

        // =========================================================================
        // 7. TAB 4: SAVE RESULTS & EXPORT CSV
        // =========================================================================
        // 7. TAB 5: SAVE RESULTS & EXPORT CSV
        // =========================================================================
        function saveCurrentScanResult() {
            if (!currentScanData) return;
            if (!getInspector()) {
                showToast('กรุณากรอกชื่อผู้ตรวจก่อนบันทึกผล', 'warning');
                const ip = document.getElementById('inspector-name'); if (ip) ip.focus();
                return;
            }
            if (currentScanData.lowConfidence && !window._confirmLowConfidence) {
                window._confirmLowConfidence = true;
                showToast('ภาพนี้หาจุดมาร์คไม่ครบ ตรวจดูผลให้แน่ใจแล้วกดบันทึกอีกครั้งเพื่อยืนยัน', 'warning');
                return;
            }
            window._confirmLowConfidence = false;
            if (currentScanData.absent) { saveAsAbsent(); return; }


            const editedId = document.getElementById('scanned-student-id').value.trim() || 'ไม่ระบุ';
            const matchedStudent = findStudentById(editedId);

            if (!canTakeExam(editedId)) {
                showToast('รหัสนี้ไม่ได้อยู่ในชุดข้อสอบนี้ บันทึกคะแนนไม่ได้ (เพิ่มเข้าชุดที่หน้ารายชื่อนักเรียนก่อน)', 'error');
                return;
            }

            const record = {
                id: 'res_' + Date.now(),
                ...currentScanData,
                studentId: editedId,
                studentName: matchedStudent ? matchedStudent.name : 'ไม่ระบุชื่อในระบบ',
                studentRoom: matchedStudent ? (matchedStudent.room || '-') : '-',
                inspector: getInspector(),
                savedAt: Date.now(),
                setId: appState.activeSetId
            };

            appState.results.unshift(record);
            appState.resultSet[record.id] = appState.activeSetId;
            setTimeout(populateScanQuickPick, 0);
            logEvent('บันทึกผลตรวจ', `${editedId} ${record.studentName} คะแนน ${record.totalScore}/${record.maxScore}${record.lowConfidence ? ' (หามุมไม่ครบ ยืนยันแล้ว)' : ''}`);
            markPending(record.id);
            cloudCall('addResults', { results: [record] }).then(r => { if (r) unmarkPending([record.id]); }).catch(cloudError);
            saveToLocalStorage(false);
            updateHeaderSummaries();
            populateResultsRoomFilter();
            renderResultsTable();

            document.getElementById('btn-save-scan').disabled = true;
            const nb = document.getElementById('next-scan-bar');
            if (nb) { nb.classList.remove('hidden'); lucide.createIcons(); setTimeout(() => nb.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100); }
            showToast(`บันทึกผลคะแนนของ ${matchedStudent ? matchedStudent.name : 'รหัส ' + editedId} เรียบร้อยแล้ว`, 'success');
        }

        function deleteResultRecord(id) {
            const _r = appState.results.find(r => r.id === id);
            logEvent('ลบผลตรวจ', _r ? `${_r.studentId} ${_r.studentName || ''} (${_r.totalScore}/${_r.maxScore}) ผู้ตรวจเดิม ${_r.inspector || '-'}` : id);
            appState.results = appState.results.filter(r => r.id !== id);
            appState.pendingResultIds = pendingIds().filter(x => x !== id);
            setTimeout(populateScanQuickPick, 0);
            markDeleted([id]);
            cloudDeleteResults([id]).catch(cloudError);
            saveToLocalStorage(false);
            updateHeaderSummaries();
            populateResultsRoomFilter();
            renderResultsTable();
        }

        function clearAllResults() {
            const mine = setResults();
            if (!mine.length || !confirm(`ลบผลตรวจ ${mine.length} รายการของชุด "${appState.examName}" ใช่หรือไม่?`)) return;
            appState.results = appState.results.filter(r => !mine.includes(r));
            markDeleted(mine.map(r => r.id));
            cloudDeleteResults(mine.map(r => r.id)).catch(cloudError);
            logEvent('ล้างผลตรวจทั้งชุด', `${mine.length} รายการ`);
            { const _gone = new Set(mine.map(r => r.id)); appState.pendingResultIds = pendingIds().filter(x => !_gone.has(x)); }
            setTimeout(populateScanQuickPick, 0);
            saveToLocalStorage(false);
            updateHeaderSummaries();
            populateResultsRoomFilter();
            renderResultsTable();
            showToast('ล้างประวัติผลการตรวจทั้งหมดแล้ว', 'info');
        }

        // ผลตรวจของชุดข้อสอบที่เลือก ตามตัวกรองห้อง + ผู้ตรวจ (ใช้ร่วมกันทั้งตาราง CSV และส่งออก Google Sheets)
        function filteredResultRecords(withSearch) {
            const roomFilter = document.getElementById('filter-results-room')?.value || '';
            const who = document.getElementById('filter-results-inspector')?.value || '';
            const search = withSearch ? (document.getElementById('filter-results-search')?.value || '').toLowerCase().trim() : '';
            return setResults().filter(rec => {
                const liveStu = findStudentById(rec.studentId);
                const displayName = liveStu ? liveStu.name : (rec.studentName || 'ไม่ระบุชื่อในระบบ');
                const displayRoom = liveStu ? (liveStu.room || '-') : (rec.studentRoom || '-');
                const insp = rec.inspector || '';
                if (roomFilter && displayRoom !== roomFilter) return false;
                if (who && (who === '__none__' ? insp !== '' : insp !== who)) return false;
                if (search && !(String(rec.studentId).toLowerCase().includes(search) || displayName.toLowerCase().includes(search) || insp.toLowerCase().includes(search))) return false;
                return true;
            });
        }

        function populateResultsInspectorFilter() {
            const sel = document.getElementById('filter-results-inspector');
            if (!sel) return;
            const prev = sel.value;
            const names = new Set(); let hasNone = false;
            setResults().forEach(r => { if (r.inspector) names.add(r.inspector); else hasNone = true; });
            sel.innerHTML = '<option value="">ผู้ตรวจทุกคน</option>';
            Array.from(names).sort((a, b) => a.localeCompare(b, 'th')).forEach(n => {
                const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o);
            });
            if (hasNone) { const o = document.createElement('option'); o.value = '__none__'; o.textContent = '(ไม่ระบุผู้ตรวจ)'; sel.appendChild(o); }
            sel.value = (prev && (names.has(prev) || (prev === '__none__' && hasNone))) ? prev : '';
        }

        function populateResultsRoomFilter() {
            populateResultsInspectorFilter();
            const roomSel = document.getElementById('filter-results-room');
            if (!roomSel) return;
            const prevVal = roomSel.value;

            const rooms = new Set();
            appState.students.forEach(s => { if (s.room && s.room !== '-') rooms.add(s.room); });
            setResults().forEach(r => { if (r.studentRoom && r.studentRoom !== '-') rooms.add(r.studentRoom); });

            roomSel.innerHTML = '<option value="">ทุกห้องเรียน</option>';
            Array.from(rooms).sort().forEach(rm => {
                roomSel.innerHTML += `<option value="${escHtml(rm)}">${escHtml(rm)}</option>`;
            });
            if (prevVal && rooms.has(prevVal)) {
                roomSel.value = prevVal;
            }
        }

        function resultStatusText(rec) { return rec && rec.absent ? 'ขาดสอบ' : (rec && rec.cancelled ? 'ยกเลิกกระดาษคำตอบ' : 'เข้าสอบ'); }
function renderResultsTable() {
            const thead = document.getElementById('results-table-head');
            const tbody = document.getElementById('results-table-body');
            const emptyState = document.getElementById('results-empty-state');

            // Build Dynamic Header with Student Info & Subject Columns
            let headHtml = `
                <th class="py-3 px-4">ลำดับ</th>
                <th class="py-3 px-4">รหัสนักเรียน</th>
                <th class="py-3 px-4">ชื่อ - นามสกุล</th>
                <th class="py-3 px-4 text-center">ห้อง</th>
            `;
            appState.subjects.forEach(sub => {
                headHtml += `<th class="py-3 px-4 text-center">${escHtml(sub.name)}</th>`;
            });
            headHtml += `
                <th class="py-3 px-4 text-center">คะแนนรวม</th>
                <th class="py-3 px-4 text-center">ถูก / ผิด</th>
                <th class="py-3 px-4">ผู้ตรวจ</th>
                <th class="py-3 px-4 text-right">จัดการ</th>
            `;
            thead.innerHTML = headHtml;

            const filteredResults = filteredResultRecords(true);

            const countLabel = document.getElementById('results-filtered-count');
            if (countLabel) countLabel.textContent = filteredResults.length;

            if (filteredResults.length === 0) {
                tbody.innerHTML = '';
                emptyState.classList.remove('hidden');
                refreshAttendanceUi();
                return;
            }

            emptyState.classList.add('hidden');
            tbody.innerHTML = '';

            filteredResults.forEach((rec, index) => {
                const liveStu = findStudentById(rec.studentId);
                const displayName = liveStu ? liveStu.name : (rec.studentName || 'ไม่ระบุชื่อในระบบ');
                const displayRoom = liveStu ? (liveStu.room || '-') : (rec.studentRoom || '-');

                let subCells = '';
                appState.subjects.forEach(sub => {
                    const foundSub = rec.subjectScores.find(s => s.id === sub.id || s.name === sub.name);
                    const scoreText = foundSub ? `${foundSub.score} / ${foundSub.maxScore}` : '-';
                    subCells += `<td class="py-3 px-4 text-center text-slate-600">${scoreText}</td>`;
                });

                const tr = document.createElement('tr');
                tr.className = 'hover:bg-slate-50/80 transition-colors';
                tr.innerHTML = `
                    <td class="py-3 px-4 text-slate-500">${filteredResults.length - index}</td>
                    <td class="py-3 px-4 font-mono font-bold text-slate-900 tracking-wider">${escHtml(rec.studentId)}</td>
                    <td class="py-3 px-4 font-medium text-slate-800">${escHtml(displayName)}${rec.absent ? ' <span class="ml-1 text-[10px] font-bold bg-slate-800 text-white px-1.5 py-0.5 rounded">ขาดสอบ</span>' : ''}${rec.cancelled ? ' <span class="ml-1 text-[10px] font-bold border border-slate-800 text-slate-800 px-1.5 py-0.5 rounded">ยกเลิก</span>' : ''}</td>
                    <td class="py-3 px-4 text-center">
                        <span class="bg-slate-100 text-slate-700 text-xs px-2 py-0.5 rounded-lg">${escHtml(displayRoom)}</span>
                    </td>
                    ${subCells}
                    <td class="py-3 px-4 text-center font-bold text-indigo-600">${rec.totalScore} / ${rec.maxScore}</td>
                    <td class="py-3 px-4 text-center text-xs">
                        <span class="text-emerald-600 font-semibold">${rec.correctCount}</span> / 
                        <span class="text-rose-600 font-semibold">${rec.wrongCount}</span>
                    </td>
                    <td class="py-3 px-4 text-xs text-slate-600">${escHtml(rec.inspector || '-')}</td>
                    <td class="py-3 px-4 text-right">
                        <button data-id="${escHtml(rec.id)}" onclick="deleteResultRecord(this.dataset.id)" class="text-slate-400 hover:text-rose-600 p-1 rounded-lg transition-colors" title="ลบรายการนี้">
                            <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);
            });

            lucide.createIcons();
            refreshAttendanceUi();
        }

        function refreshAttendanceUi() {
            try { updateAttendanceBadge(); if (!document.getElementById('attendance-box').classList.contains('hidden')) renderAttendance(); } catch (e) {}
        }

        function exportResultsCSV() {
            if (setResults().length === 0) {
                showToast('ยังไม่มีข้อมูลคะแนนสำหรับส่งออกครับ', 'warning');
                return;
            }

            // Build CSV Headers including Student Name & Room
            const headers = ['ลำดับ', 'รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน'];
            appState.subjects.forEach(sub => {
                headers.push(`${sub.name} (คะแนน)`);
            });
            headers.push('คะแนนรวม', 'คะแนนเต็ม', 'ตอบถูก (ข้อ)', 'ตอบผิด (ข้อ)', 'ไม่ฝน/โมฆะ (ข้อ)', 'เวลาที่ตรวจ', 'ผู้ตรวจ', 'สถานะ');
            const _q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

            const rows = [headers.map(_q).join(',')];

            const _csvRecs = filteredResultRecords(false);
            if (!_csvRecs.length) { showToast('ไม่มีผลคะแนนตามตัวกรองที่เลือก', 'warning'); return; }
            _csvRecs.forEach((rec, idx) => {
                const liveStu = findStudentById(rec.studentId);
                const displayName = liveStu ? liveStu.name : (rec.studentName || 'ไม่ระบุชื่อในระบบ');
                const displayRoom = liveStu ? (liveStu.room || '-') : (rec.studentRoom || '-');

                const row = [
                    idx + 1,
                    _q(rec.studentId),
                    _q(displayName),
                    _q(displayRoom)
                ];
                appState.subjects.forEach(sub => {
                    const foundSub = rec.subjectScores.find(s => s.id === sub.id || s.name === sub.name);
                    row.push(foundSub ? foundSub.score : 0);
                });
                row.push(rec.totalScore, rec.maxScore, rec.correctCount, rec.wrongCount, rec.invalidCount, _q(rec.timestamp), `"${String(rec.inspector || '-').replace(/"/g, '""')}"`, _q(resultStatusText(rec)));
                rows.push(row.join(','));
            });

            // UTF-8 BOM so Thai characters open cleanly in Microsoft Excel
            const csvContent = '\uFEFF' + rows.join('\n');
            const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);

            const link = document.createElement('a');
            link.href = url;
            link.download = `ผลคะแนน_${appState.examName.replace(/\s+/g, '_')}.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1500);

            showToast('ส่งออกไฟล์ CSV เรียบร้อยแล้ว', 'success');
        }
    