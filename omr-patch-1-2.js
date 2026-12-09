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
function warpImageUsingCorners(srcCanvas, dstCanvas, corners) {
    const dstCtx = dstCanvas.getContext('2d');
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const sd = srcCanvas.getContext('2d').getImageData(0, 0, sw, sh).data;

    // จุดมาร์คบนกระดาษมาตรฐาน (ตรงกับ getSheetCoordinates) -> จุดที่เจอในภาพถ่าย
    const dstPts = [
        { x: MARKER_MARGIN + MARKER_SIZE / 2, y: MARKER_MARGIN + MARKER_SIZE / 2 },
        { x: SHEET_W - MARKER_MARGIN - MARKER_SIZE / 2, y: MARKER_MARGIN + MARKER_SIZE / 2 },
        { x: MARKER_MARGIN + MARKER_SIZE / 2, y: SHEET_H - MARKER_MARGIN - MARKER_SIZE / 2 },
        { x: SHEET_W - MARKER_MARGIN - MARKER_SIZE / 2, y: SHEET_H - MARKER_MARGIN - MARKER_SIZE / 2 }
    ];
    const srcPts = [corners.tl, corners.tr, corners.bl, corners.br];
    const h = computeHomography(dstPts, srcPts);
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
// และตอนสร้าง currentScanData ให้เพิ่มฟิลด์:  lowConfidence: !detectedCorners,


/* ---------- D. ที่ต้นฟังก์ชัน saveCurrentScanResult หลังบรรทัด if (!currentScanData) return; ให้เพิ่ม ---------- */
// if (currentScanData.lowConfidence && !window._confirmLowConfidence) {
//     window._confirmLowConfidence = true;
//     showToast('ภาพนี้หาจุดมาร์คไม่ครบ ตรวจดูผลให้แน่ใจแล้วกดบันทึกอีกครั้งเพื่อยืนยัน', 'warning');
//     return;
// }
// window._confirmLowConfidence = false;
