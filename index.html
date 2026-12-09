#!/usr/bin/env python3
"""รวมแพตช์ลงไฟล์ SmartOMR Pro: perspective 4 จุด, เตือนเมื่อหามุมไม่เจอ, ซิงก์ Google Sheets
วิธีใช้:  python3 merge_omr.py ไฟล์เดิม.html [ไฟล์ผลลัพธ์.html]
ต้องวางไฟล์นี้ไว้โฟลเดอร์เดียวกับ omr-patch-1-2.js และ omr-patch-sheets.js
ถ้าหาจุดที่ต้องแก้ไม่เจอหรือเจอซ้ำ จะหยุดและไม่เขียนไฟล์ผลลัพธ์"""
import re, sys, os

if len(sys.argv) < 2:
    sys.exit(__doc__)
src = sys.argv[1]
dst = sys.argv[2] if len(sys.argv) > 2 else 'omr-merged.html'
here = os.path.dirname(os.path.abspath(__file__))
rd = lambda p, e='utf-8': open(p, encoding=e).read()

html = rd(src)
p12 = rd(os.path.join(here, 'omr-patch-1-2.js'))
psh = rd(os.path.join(here, 'omr-patch-sheets.js'))

errors = []
def sub1(name, pattern, repl, text, flags=re.S):
    n = len(re.findall(pattern, text, flags))
    if n != 1:
        errors.append(f'{name}: พบ {n} จุด (ต้องพบ 1 จุด)')
        return text
    return re.sub(pattern, lambda m: repl(m) if callable(repl) else repl, text, count=1, flags=flags)

# --- ข้อ 1-2: perspective + เตือนเมื่อหามุมไม่เจอ ---
html = sub1('ฟังก์ชัน warp เดิม', r'// Affine/Bilinear Perspective Warp.*?(?=// Sample darkness inside circular bubble ROI)', '', html)
html = sub1('return ของ findFourCornerMarkers',
    r'return\s*\{\s*tl:\s*found\[0\],\s*tr:\s*found\[1\],\s*bl:\s*found\[2\],\s*br:\s*found\[3\]\s*\};',
    "const r = found.map(p => refineMarkerCenter(bin, w, h, p, boxRadius));\n            return { tl: r[0], tr: r[1], bl: r[2], br: r[3] };", html)
badge = ("if (detectedCorners) {\n"
 "                statusBadge.textContent = 'พบจุดมาร์ค 4 มุม ดัดภาพแบบ perspective แล้ว';\n"
 "                statusBadge.className = 'text-xs bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-full font-semibold';\n"
 "            } else {\n"
 "                statusBadge.textContent = 'ไม่พบจุดมาร์คครบ 4 มุม: ผลอาจคลาดเคลื่อน ควรถ่ายใหม่';\n"
 "                statusBadge.className = 'text-xs bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full font-semibold';\n"
 "            }\n"
 "            window._confirmLowConfidence = false;\n")
html = sub1('ป้ายสถานะสแกน', r"statusBadge\.textContent\s*=\s*detectedCorners\s*\?[^\n]*\n\s*statusBadge\.className\s*=[^\n]*\n", badge, html)
html = sub1('timestamp ใน currentScanData',
    r"(timestamp:\s*new Date\(\)\.toLocaleTimeString\('th-TH',\s*\{\s*hour:\s*'2-digit',\s*minute:\s*'2-digit'\s*\}\))",
    lambda m: m.group(1) + ",\n                lowConfidence: !detectedCorners", html)
confirm = ("\n            if (currentScanData.lowConfidence && !window._confirmLowConfidence) {\n"
 "                window._confirmLowConfidence = true;\n"
 "                showToast('ภาพนี้หาจุดมาร์คไม่ครบ ตรวจดูผลให้แน่ใจแล้วกดบันทึกอีกครั้งเพื่อยืนยัน', 'warning');\n"
 "                return;\n            }\n            window._confirmLowConfidence = false;\n")
html = sub1('saveCurrentScanResult', r"(function saveCurrentScanResult\(\)\s*\{\s*if \(!currentScanData\) return;)", lambda m: m.group(1) + confirm, html)

# --- Google Sheets hooks ---
html = sub1('onload', r"(ensureAnswerKeysPopulated\(\);\s*renderAll\(\);\s*lucide\.createIcons\(\);)", lambda m: m.group(1) + "\n            cloudInit();", html)
html = sub1('saveToLocalStorage', r"(localStorage\.setItem\(STORAGE_KEY,\s*JSON\.stringify\(appState\)\);)",
    lambda m: m.group(1) + "\n                if (!window._cloudPulling) scheduleCloudSync();", html)
html = sub1('เพิ่มผลตรวจ', r"(appState\.results\.unshift\(record\);)", lambda m: m.group(1) + "\n            cloudCall('addResults', { results: [record] }).catch(cloudError);", html)
html = sub1('ลบผลตรวจ', r"(appState\.results\s*=\s*appState\.results\.filter\(r\s*=>\s*r\.id\s*!==\s*id\);)",
    lambda m: m.group(1) + "\n            cloudCall('deleteResult', { id: id }).catch(cloudError);", html)
html = sub1('ล้างผลตรวจ', r"(appState\.results\s*=\s*\[\];)", lambda m: m.group(1) + "\n            cloudCall('clearResults').catch(cloudError);", html)

# --- การ์ด HTML ของ Google Sheets (ดึงจากคอมเมนต์ในไฟล์แพตช์) ---
m = re.search(r"/\* ---------- 1\. HTML การ์ดเชื่อมต่อ ----------\n(.*?)\n\*/", psh, re.S)
if not m:
    errors.append('ไม่พบบล็อก HTML การ์ดในไฟล์ omr-patch-sheets.js')
else:
    card = m.group(1)
    i = html.find('id="tab-setup"')
    j = html.find('<div class="grid grid-cols-1 lg:grid-cols-12 gap-6">', i) if i >= 0 else -1
    if j < 0:
        errors.append('ไม่พบตำแหน่งวางการ์ดในแท็บตั้งค่า')
    else:
        html = html[:j] + card + '\n\n            ' + html[j:]

# --- ฉีดโค้ดแพตช์ก่อน window.onload ---
psh_js = psh.replace("cloud.url = document.getElementById('cloud-url').value.trim();",
    "cloud.url = document.getElementById('cloud-url').value.trim();\n    if (cloud.url && !/^https?:\\/\\//.test(cloud.url)) cloud.url = 'https://' + cloud.url;")
html = sub1('window.onload', r"(window\.onload\s*=\s*function\(\)\s*\{)", lambda m: p12 + "\n\n" + psh_js + "\n\n        " + m.group(1), html)

if errors:
    print('รวมไฟล์ไม่สำเร็จ ไม่ได้เขียนไฟล์ผลลัพธ์:')
    for e in errors: print(' -', e)
    sys.exit(1)
open(dst, 'w', encoding='utf-8').write(html)
print('สำเร็จ ->', dst)
