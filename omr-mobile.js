/* เสริม: เตือนก่อนอัปเดตคะแนนรหัสซ้ำ + ตารางแบบการ์ดบนมือถือ (โหลดหลังโค้ดหลัก) */
(function () {
    const sid = v => normalizeStudentId(v);
    const sameStudent = id => setResults().filter(r => sid(r.studentId) === sid(id));
    const describe = r => r.absent ? 'ขาดสอบ' : `${r.totalScore}/${r.maxScore} คะแนน`;

    // ลบรายการเก่าหลังจากบันทึกรายการใหม่สำเร็จแล้วเท่านั้น (ข้อมูลจึงไม่หายถ้าบันทึกไม่ผ่าน)
    function replaceOld(before) {
        const added = appState.results.filter(r => !before.has(r.id));
        if (!added.length) return;
        const ids = [];
        added.forEach(n => sameStudent(n.studentId).forEach(o => {
            if (before.has(o.id)) {
                ids.push(o.id);
                logEvent('อัปเดตผลตรวจ', `${n.studentId} ${n.studentName} เดิม ${describe(o)} ใหม่ ${describe(n)}`);
            }
        }));
        if (!ids.length) return;
        appState.results = appState.results.filter(r => !ids.includes(r.id));
        appState.pendingResultIds = pendingIds().filter(x => !ids.includes(x));
        markDeleted(ids);
        saveToLocalStorage(false);
        showToast('อัปเดตคะแนนแทนรายการเดิมแล้ว', 'success');
        // ลบใน Google Sheets และวาดหน้าจอใหม่เบื้องหลัง
        setTimeout(() => {
            cloudDeleteResults(ids).catch(cloudError);
            updateHeaderSummaries();
            populateResultsRoomFilter();
            renderResultsTable();
            populateScanQuickPick();
        }, 0);
    }

    // ดึงผลจากเครื่องอื่นไว้ล่วงหน้าแบบเบื้องหลัง ตอนอ่านรหัสได้ (ไม่เกิน 1 ครั้งใน 10 วินาที)
    let lastPull = 0;
    const showMatch = window.updateScannedStudentMatch;
    window.updateScannedStudentMatch = function (...args) {
        if (Date.now() - lastPull > 10000) {
            lastPull = Date.now();
            pullResultsFromCloud().catch(() => {});
        }
        return showMatch(...args);
    };

    const saveScan = window.saveCurrentScanResult;
    window.saveCurrentScanResult = function () {
        const scan = currentScanData;
        const idBox = document.getElementById('scanned-student-id');
        const id = idBox ? idBox.value.trim() : '';
        // กรณีที่โค้ดเดิมยังไม่บันทึก หรือยังไม่รู้รหัส ให้ทำงานตามเดิม
        if (!scan || scan.absent || !getInspector() || !id || id === 'ไม่ระบุ' || id.includes('?')
            || (scan.lowConfidence && !window._confirmLowConfidence) || !canTakeExam(id)) return saveScan();

        const old = sameStudent(id);
        if (old.length) {
            const o = old[0];
            const now = scan.totalScore + '/' + scan.maxScore + ' คะแนน';
            if (!confirm(`รหัส ${id} ${o.studentName || ''} บันทึกไว้แล้ว\n\nเดิม: ${describe(o)} (ผู้ตรวจ ${o.inspector || '-'})\nใหม่: ${now}\n\nต้องการอัปเดตเป็นคะแนนใหม่หรือไม่?`)) {
                showToast('ยังไม่ได้บันทึก คะแนนเดิมยังอยู่', 'info');
                return;
            }
        }
        const before = new Set(appState.results.map(r => r.id));
        saveScan();
        replaceOld(before);
    };

    const saveAbsent = window.commitAbsentRecords;
    window.commitAbsentRecords = function (stus, opts) {
        const dup = stus.filter(s => sid(s.id) && sameStudent(s.id).length);
        if (dup.length && !confirm(`มีผลบันทึกอยู่แล้ว:\n${dup.map(s => `${s.id} ${s.name} (${describe(sameStudent(s.id)[0])})`).join('\n')}\n\nต้องการอัปเดตเป็น "ขาดสอบ" หรือไม่?`)) return;
        const before = new Set(appState.results.map(r => r.id));
        saveAbsent(stus, opts);
        replaceOld(before);
    };

    // ประมวลผลภาพใหม่หลังหยุดเลื่อนแถบความไว ไม่ให้แถบกระตุก
    const applyThreshold = window.updateThresholdLabel;
    let thresholdTimer;
    window.updateThresholdLabel = function (val) {
        document.getElementById('threshold-val-label').textContent = val + '%';
        clearTimeout(thresholdTimer);
        thresholdTimer = setTimeout(() => applyThreshold(val), 250);
    };

    // ใส่ชื่อคอลัมน์ให้แต่ละช่อง เพื่อแสดงตารางเป็นการ์ดบนจอเล็ก
    ['results-table-body', 'students-table-body'].forEach(bodyId => {
        const body = document.getElementById(bodyId);
        if (!body || !body.closest('table')) return;
        const table = body.closest('table');
        table.classList.add('m-cards');
        const label = () => {
            const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
            body.querySelectorAll('tr').forEach(tr => [...tr.children].forEach((td, i) => {
                if (td.tagName === 'TD') td.dataset.label = heads[i] || '';
            }));
        };
        new MutationObserver(label).observe(body, { childList: true });
        label();
    });
})();
