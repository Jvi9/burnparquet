// Prevent browser from opening files on drop
["dragover", "drop"].forEach(evt => {
    document.addEventListener(evt, e => {
        e.preventDefault();
    });
});
(async function(){
    let hyparquetModule = null;
    let allFiles = []; 
    let activeCharts = [];
    let currentRows = [];

    const ui = {
        status: document.getElementById("status"), fileSearch: document.getElementById("fileSearch"),
        fileList: document.getElementById("fileList"), summarySection: document.getElementById("summary-section"),
        statsGrid: document.getElementById("statsGrid"), graphs: document.getElementById("graphs"),
        graphsContainer: document.getElementById("graphs-container"), tableContainer: document.getElementById("tableContainer"),
        tableSection: document.getElementById("table-section"), jsonSection: document.getElementById("json-section"),
        jsonViewer: document.getElementById("jsonViewer"), treeDiv: document.getElementById("tree"),
        treeToggle: document.getElementById("treeToggle")
    };

    function syntaxHighlight(obj) {
        const json = JSON.stringify(obj, null, 4).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, function (match) {
            let cls = 'json-number';
            if (/^"/.test(match)) cls = /:$/.test(match) ? 'json-key' : 'json-string';
            else if (/true|false/.test(match)) cls = 'json-boolean';
            else if (/null/.test(match)) cls = 'json-null';
            return `<span class="${cls}">${match}</span>`;
        });
    }

    function isTimeCol(c, v) {
        const n = c.toLowerCase();
        return ["time", "date", "timestamp"].some(k => n.includes(k)) || v instanceof Date || (typeof v === 'string' && !isNaN(Date.parse(v)) && v.length > 10);
    }

    function formatGraphDate(v) {
        const d = new Date(v);
        return isNaN(d.getTime()) ? v : `${d.getDate().toString().padStart(2,'0')}-${(d.getMonth()+1).toString().padStart(2,'0')}-${d.getFullYear().toString().slice(-2)}`;
    }

    async function ensureHyparquet(){
        if (hyparquetModule) return hyparquetModule;
        hyparquetModule = await import("https://unpkg.com/hyparquet@latest?module");
        return hyparquetModule;
    }
    function pivotLongToWide(rows, timeCol = "timestamp", varCol = "variable", valCol = "value") {
        const byTime = new Map();

        for (const row of rows) {
            const t = row[timeCol];
            const v = row[varCol];
            const val = row[valCol];

            if (!byTime.has(t)) {
                byTime.set(t, { [timeCol]: t });
            }

            byTime.get(t)[v] = val;
        }

        return Array.from(byTime.values());
    }

    function normalizeRows(rows) {
        if (!rows || rows.length === 0) return rows;

        const first = rows[0];

        // Detect long format: timestamp | variable | value
        const isLongFormat =
            ("variable" in first) &&
            ("value" in first);

        if (!isLongFormat) {
            // Already wide format
            console.log("Detected wide format parquet");
            return rows;
        }

        console.log("Detected long format parquet → pivoting to wide");

        // Pivot long → wide
        let wide = pivotLongToWide(rows);

        if (!wide || wide.length === 0) return wide;

        // Detect time column
        const timeCol = Object.keys(wide[0]).find(c =>
            c.toLowerCase().includes("time") ||
            c.toLowerCase().includes("date")
        );

        // Sort by time ascending (oldest → newest)
        if (timeCol) {
            wide.sort((a, b) => {
                const ta = new Date(a[timeCol]).getTime();
                const tb = new Date(b[timeCol]).getTime();
                return ta - tb;
            });
        }

        // Ensure all rows have the same set of columns (important for table & graphs)
        const allKeys = new Set();
        wide.forEach(r => Object.keys(r).forEach(k => allKeys.add(k)));

        wide = wide.map(r => {
            const out = { ...r };
            allKeys.forEach(k => {
                if (!(k in out)) out[k] = null;
            });
            return out;
        });

        return wide;
    }

    function renderStats(rows) {
        ui.summarySection.style.display = 'block';
        ui.statsGrid.innerHTML = "";
        const cols = Object.keys(rows[0]);
        cols.forEach(col => {
            const vals = rows.map(r => r[col]).filter(v => typeof v === 'number');
            if (vals.length > 0) {
                const avg = (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
                const min = Math.min(...vals).toFixed(2);
                const max = Math.max(...vals).toFixed(2);
                ui.statsGrid.innerHTML += `<div class="stat-box"><div class="stat-label">${col}</div><div class="stat-value">μ ${avg}</div><div class="stat-range">range: [${min} ... ${max}]</div></div>`;
            }
        });
    }

    window.rowClick = (idx, el) => {
        document.querySelectorAll('tr').forEach(r => r.classList.remove('active-row'));
        el.classList.add('active-row');
        ui.jsonSection.style.display = 'block';
        ui.jsonViewer.innerHTML = syntaxHighlight(currentRows[idx]);
        activeCharts.forEach(chart => {
            chart.setActiveElements([{ datasetIndex: 0, index: idx }]);
            chart.tooltip.setActiveElements([{ datasetIndex: 0, index: idx }]);
            chart.update('none');
        });
    };

    function renderTable(rows){
        ui.tableSection.style.display = 'block';
        const cols = Object.keys(rows[0]);
        let html = `<table><thead><tr>`;
        cols.forEach(c => {
            html += `<th onclick="window.sortByColumn('${c}')"
                        style="cursor:pointer">
                        ${c} ⬍
                    </th>`;
        });
        html += `</tr></thead><tbody>`;
        rows.forEach((r, idx) => {
            html += `<tr onclick="window.rowClick(${idx}, this)">`;
            cols.forEach(c => {
                let val = r[c] ?? "";
                if (typeof val === 'object') val = JSON.stringify(val);
                html += `<td>${val}</td>`;
            });
            html += `</tr>`;
        });
        ui.tableContainer.innerHTML = html + "</tbody></table>";
    }
    window.sortByColumn = sortByColumn;

    function renderGraphs(rows){
        activeCharts.forEach(c => c.destroy());
        activeCharts = [];
        ui.graphs.innerHTML = "";

        if (!rows || rows.length === 0) return;

        const cols = Object.keys(rows[0]);
        const timeCol = cols.find(c => isTimeCol(c, rows[0][c]));
        const valueCols = cols.filter(c => {
            // Column is numeric if it has at least ONE numeric value in the dataset
            return rows.some(r => typeof r[c] === 'number' && !isNaN(r[c]));
        });
        if (valueCols.length === 0) return;

        ui.graphsContainer.style.display = 'block';

        valueCols.forEach(col => {
            // Build full series
            const fullData = rows.map(r => r[col]);
            const fullLabels = rows.map((r, i) =>
                timeCol ? formatGraphDate(r[timeCol]) : i
            );

            // Find first and last valid value for this variable
            let firstIdx = 0;
            let lastIdx = fullData.length - 1;

            while (firstIdx < fullData.length &&
                (fullData[firstIdx] === null || fullData[firstIdx] === undefined)) {
                firstIdx++;
            }

            while (lastIdx >= 0 &&
                (fullData[lastIdx] === null || fullData[lastIdx] === undefined)) {
                lastIdx--;
            }

            // If no valid data at all, skip this variable
            if (firstIdx > lastIdx) return;

            // Slice to the effective window for this variable
            const data = fullData.slice(firstIdx, lastIdx + 1);
            const labels = fullLabels.slice(firstIdx, lastIdx + 1);

            const card = document.createElement("div");
            card.className = "card graph-card";
            card.innerHTML = `<h4>${col}</h4><div class="graph-wrapper"><canvas></canvas></div>`;
            ui.graphs.appendChild(card);

            const chart = new Chart(card.querySelector("canvas"), {
                type: "line",
                data: {
                    labels: labels,
                    datasets: [{
                        label: col,
                        data: data,
                        spanGaps: false,
                        borderColor: '#0055ff',
                        backgroundColor: 'rgba(74, 93, 69, 0.05)',
                        fill: true,
                        tension: 0.3,
                        pointRadius: 2
                    }]
                },
                options: { 
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: (ctx) => `${col}: ${ctx.parsed.y}`
                            }
                        }
                    },
                    scales: {
                        x: {
                            ticks: {
                                autoSkip: true,
                                maxTicksLimit: 6
                            }
                        }
                    }
                }
            });

            activeCharts.push(chart);
        });
    }

    async function walkDir(handle, path=""){
        let files = []; let tree = "";
        for await (const [name, entry] of handle.entries()){
            const fullPath = path + name;
            if (entry.kind === "file"){ files.push({ name: fullPath, handle: entry }); tree += "📄 " + name + "\n"; } 
            else { tree += "📁 " + name + "/\n"; const nested = await walkDir(entry, fullPath + "/"); files.push(...nested.files); tree += nested.tree.replace(/^/gm, "  "); }
        }
        return { files, tree };
    }

    function renderFileList(filteredFiles){
        ui.fileList.innerHTML = "";
        filteredFiles.forEach(f => {
            const btn = document.createElement("button");
            btn.textContent = f.name;
            btn.onclick = async () => {
                const ext = f.name.split(".").pop().toLowerCase();
                const file = await f.handle.getFile();
                [ui.summarySection, ui.graphsContainer, ui.tableSection, ui.jsonSection].forEach(el => el.style.display = 'none');
                if (ext === "parquet") {
                    const mod = await ensureHyparquet();
                    const rawRows = await mod.parquetReadObjects({ file: await file.arrayBuffer(), rowStart: 0, rowEnd: 10000 });
                    currentRows = normalizeRows(rawRows);
                    renderStats(currentRows); 
                    renderTable(currentRows); 
                    renderGraphs(currentRows);
                } else if (ext === "json" || ext === "txt") {
                    ui.jsonSection.style.display = 'block';
                    const text = await file.text();
                    try { ui.jsonViewer.innerHTML = syntaxHighlight(JSON.parse(text)); } catch(e) { ui.jsonViewer.textContent = text; }
                }
            };
            ui.fileList.appendChild(btn);
        });
    }

    function sortByColumn(col, asc = true) {
        currentRows.sort((a, b) => {
            if (a[col] == null) return 1;
            if (b[col] == null) return -1;

            // Numeric vs string safe compare
            if (typeof a[col] === "number" && typeof b[col] === "number") {
                return asc ? a[col] - b[col] : b[col] - a[col];
            } else {
                return asc
                    ? String(a[col]).localeCompare(String(b[col]))
                    : String(b[col]).localeCompare(String(a[col]));
            }
        });

        renderTable(currentRows);
        renderGraphs(currentRows); // keep graphs in sync with sorting
    }
    
    document.getElementById("pickFolder").onclick = async () => {
        const dir = await window.showDirectoryPicker();
        const { files, tree } = await walkDir(dir);
        allFiles = files; ui.treeDiv.textContent = tree; renderFileList(allFiles);
        ui.fileSearch.style.display = "block"; document.getElementById("treeContainer").style.display = "block"; document.getElementById("fileListContainer").style.display = "block";
    };

    ui.treeToggle.onclick = () => ui.treeDiv.classList.toggle('hidden');
    ui.fileSearch.oninput = (e) => renderFileList(allFiles.filter(f => f.name.toLowerCase().includes(e.target.value.toLowerCase())));
    document.getElementById("copyJson").onclick = () => navigator.clipboard.writeText(ui.jsonViewer.innerText);
})();