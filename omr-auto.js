/* ตรวจอัตโนมัติ: ส่องกระดาษ > อ่าน > บันทึก > เปลี่ยนแผ่น (โหลดหลังโค้ดหลักและ omr-mobile.js) */
(function () {
    const anchor = document.querySelector('#tab-scanner button[onclick^="openInAppCamera"]');
    if (!anchor) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-auto-scan';
    btn.className = 'inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-4 py-3 rounded-xl';
    btn.textContent = '⚡ ตรวจอัตโนมัติ (ต่อเนื่อง)';
    anchor.parentNode.insertBefore(btn, anchor);

    let session = null;

    function beep(ok) {
        try {
            const a = session.audio, o = a.createOscillator(), g = a.createGain();
            o.frequency.value = ok ? 880 : 220; g.gain.value = 0.15;
            o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ok ? 0.15 : 0.4));
        } catch (e) {}
        if (navigator.vibrate) navigator.vibrate(ok ? 80 : [120, 80, 120]);
    }

    function stop() {
        if (!session) return;
        clearTimeout(session.timer);
        if (session.stream) session.stream.getTracks().forEach(t => t.stop());
        if (session.audio) session.audio.close().catch(() => {});
        session.box.remove();
        session = null;
    }

    function say(text, color) {
        const el = session.box.querySelector('#auto-status');
        el.textContent = text;
        el.style.background = color || '#1e293b';
    }

    function grab() {
        const v = session.video;
        const c = shrinkToCanvas(v, v.videoWidth, v.videoHeight);
        return _camRot ? rotateCanvasBy(c, _camRot) : c;
    }

    // อ่านแผ่นที่นิ่งแล้ว และบันทึกเฉพาะกรณีที่ไม่มีข้อสงสัย
    async function grade(s, frame) {
        currentScanData = null;
        processPhoto(frame);
        if (sheetLayout.studentIdRegion) await readIdFromRegion();
        if (session !== s) return;
        const scan = currentScanData;
        const id = document.getElementById('scanned-student-id').value.trim();
        const hold = msg => { beep(false); say(msg, '#b45309'); };
        if (!scan || scan.lowConfidence) return hold('อ่านภาพไม่ชัด ยกกระดาษออกแล้ววางใหม่');
        if (scan.absent || scan.cancelled) return hold('มีการฝนขาดสอบ/ยกเลิก: กด "ปิด" แล้วยืนยันเอง');
        const stu = findStudentById(id);
        if (!id || id.includes('?') || !canTakeExam(id)) return hold(`รหัส ${id || '-'} อ่านไม่ได้หรือไม่อยู่ในชุดนี้ ยังไม่บันทึก`);
        const name = stu ? stu.name : id;
        if (setResults().some(r => normalizeStudentId(r.studentId) === normalizeStudentId(id))) return hold(`${name} บันทึกไว้แล้ว ไม่บันทึกซ้ำ`);
        const before = appState.results.length;
        window.saveCurrentScanResult();
        if (appState.results.length === before) return hold('บันทึกไม่สำเร็จ กด "ปิด" แล้วตรวจสอบ');
        s.count++;
        beep(true);
        say(`✓ ${name}  ${scan.totalScore}/${scan.maxScore} คะแนน · เปลี่ยนแผ่นได้เลย`, '#047857');
        s.box.querySelector('#auto-count').textContent = `บันทึกแล้ว ${s.count} แผ่น`;
    }

    async function tick(s) {
        if (session !== s) return;
        try {
            if (s.video.videoWidth) {
                const frame = grab();
                const probe = processOMRImage(frame, { keyOnly: true, _rot: true });
                if (!probe.alignmentOk) {
                    s.last = '';
                    // ต้องหลุดจากกล้อง 2 ครั้งติด จึงถือว่าเปลี่ยนแผ่นแล้ว
                    if (++s.misses >= 2) { s.done = null; say('วางกระดาษให้เห็นจุดสี่เหลี่ยมครบทุกมุม'); }
                } else {
                    s.misses = 0;
                    const sig = probe.questionResults.map(r => r.filledIndices.join('')).join(',');
                    if (sig !== s.done) {
                        if (sig === s.last) { s.done = sig; await grade(s, frame); }
                        else say('พบกระดาษแล้ว ถือให้นิ่ง...', '#3730a3');
                    }
                    s.last = sig;
                }
            }
        } catch (e) {
            console.error(e);
            if (session === s) say('อ่านภาพไม่สำเร็จ: ' + (e.message || e), '#b91c1c');
        }
        if (session === s) s.timer = setTimeout(() => tick(s), 450);
    }

    async function start() {
        if (!getInspector()) {
            showToast('กรุณากรอกชื่อผู้ตรวจก่อนเริ่มตรวจอัตโนมัติ', 'warning');
            document.getElementById('inspector-name')?.focus();
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia) { showToast('เปิดกล้องไม่ได้ (ต้องเปิดผ่าน https)', 'warning'); return; }
        stop();
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;color:#fff;display:flex;flex-direction:column';
        box.innerHTML = '<p id="auto-count" style="text-align:center;font-size:13px;padding:8px">บันทึกแล้ว 0 แผ่น</p>'
            + '<div id="auto-stage" style="flex:1;min-height:0;position:relative;overflow:hidden"><video autoplay playsinline muted style="position:absolute;top:50%;left:50%;object-fit:contain"></video></div>'
            + '<p id="auto-status" role="status" style="text-align:center;font-weight:700;padding:14px">กำลังเปิดกล้อง...</p>'
            + '<div style="display:flex;gap:12px;padding:12px 16px calc(16px + env(safe-area-inset-bottom,0px))">'
            + '<button type="button" id="auto-close" style="flex:1;padding:14px;border-radius:12px;background:#475569">ปิด</button>'
            + '<button type="button" id="auto-rotate" style="padding:14px 20px;border-radius:12px;background:#334155">⟳ หมุน</button></div>';
        document.body.appendChild(box);
        const s = session = { box, video: box.querySelector('video'), last: '', done: null, misses: 0, count: 0 };
        try { s.audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
        const rotate = () => {
            const st = box.querySelector('#auto-stage'), swap = _camRot % 180 !== 0;
            s.video.style.width = (swap ? st.clientHeight : st.clientWidth) + 'px';
            s.video.style.height = (swap ? st.clientWidth : st.clientHeight) + 'px';
            s.video.style.transform = `translate(-50%,-50%) rotate(${_camRot}deg)`;
        };
        box.querySelector('#auto-close').onclick = stop;
        box.querySelector('#auto-rotate').onclick = () => { _camRot = (_camRot + 90) % 360; rotate(); };
        try {
            const stream = await startMainLensCamera();
            if (session !== s) { stream.getTracks().forEach(t => t.stop()); return; }
            s.stream = stream;
            s.video.srcObject = stream;
            rotate();
            say('วางกระดาษให้เห็นจุดสี่เหลี่ยมครบทุกมุม');
            tick(s);
        } catch (e) {
            stop();
            showToast('เปิดกล้องไม่ได้: ' + (e.message || e.name), 'error');
        }
    }
    btn.onclick = start;
})();
