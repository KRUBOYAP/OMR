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
    showToast('บันทึกลง Google Sheets ไม่สำเร็จ ข้อมูลยังอยู่ในเบราว์เซอร์', 'error');
}

async function cloudCall(action, payload) {
    if (!cloud.url) return null;
    // ใช้ text/plain เพื่อเลี่ยง CORS preflight ซึ่ง Apps Script ไม่รองรับ
    const res = await fetch(cloud.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: cloud.token }, payload || {}))
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'เกิดข้อผิดพลาด');
    return json;
}

function cloudConfigPayload() {
    return {
        examName: appState.examName,
        choiceType: appState.choiceType,
        subjects: appState.subjects,
        answerKeys: appState.answerKeys
    };
}

function scheduleCloudSync() {
    if (!cloud.url) return;
    clearTimeout(_syncTimer);
    setCloudStatus('รอบันทึกลง Google Sheets...');
    _syncTimer = setTimeout(async () => {
        try {
            await cloudCall('saveConfig', { config: cloudConfigPayload() });
            await cloudCall('saveStudents', { students: appState.students });
            setCloudStatus('ซิงก์ล่าสุด ' + new Date().toLocaleTimeString('th-TH'), true);
        } catch (e) { cloudError(e); }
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
        setCloudStatus('ชีตว่าง จึงอัปโหลดข้อมูลปัจจุบันขึ้นไปแล้ว', true);
        return;
    }
    window._cloudPulling = true;
    appState.examName = d.config.examName || appState.examName;
    appState.choiceType = d.config.choiceType || appState.choiceType;
    appState.subjects = d.config.subjects;
    appState.answerKeys = d.config.answerKeys || {};
    appState.students = d.students;
    appState.results = d.results.reverse(); // ในชีตเรียงเก่า->ใหม่ แอปแสดงใหม่->เก่า
    ensureAnswerKeysPopulated();
    saveToLocalStorage(false);
    window._cloudPulling = false;
    renderAll();
    setCloudStatus('ดึงข้อมูลแล้ว: นักเรียน ' + d.students.length + ' คน, ผลตรวจ ' + d.results.length + ' รายการ', true);
}

async function cloudConnect() {
    cloud.url = document.getElementById('cloud-url').value.trim();
    cloud.token = document.getElementById('cloud-token').value;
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
        const saved = JSON.parse(localStorage.getItem(CLOUD_KEY) || 'null');
        if (!saved || !saved.url) return;
        cloud = saved;
        document.getElementById('cloud-url').value = cloud.url;
        document.getElementById('cloud-token').value = cloud.token;
        await cloudPull();
    } catch (e) { cloudError(e); }
}
