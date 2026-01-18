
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
        let html = `<table><thead><tr>${cols.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>`;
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

    function renderGraphs(rows){
        activeCharts.forEach(c => c.destroy());
        activeCharts = [];
        ui.graphs.innerHTML = "";
        const cols = Object.keys(rows[0]);
        const timeCol = cols.find(c => isTimeCol(c, rows[0][c]));
        const valueCols = cols.filter(c => typeof rows[0][c] === 'number');

        if (valueCols.length > 0) {
            ui.graphsContainer.style.display = 'block';
            valueCols.forEach(col => {
                const card = document.createElement("div");
                card.className = "card graph-card";
                card.innerHTML = `<h4>${col}</h4><div class="graph-wrapper"><canvas></canvas></div>`;
                ui.graphs.appendChild(card);
                const chart = new Chart(card.querySelector("canvas"), {
                    type: "line",
                    data: {
                        labels: rows.map((r, i) => timeCol ? formatGraphDate(r[timeCol]) : i),
                        datasets: [{
                            label: col,
                            data: rows.map(r => r[col]),
                            borderColor: '#0055ff',
                            backgroundColor: 'rgba(74, 93, 69, 0.05)',
                            fill: true, tension: 0.3, pointRadius: 2
                        }]
                    },
                    options: { 
                        responsive: true, maintainAspectRatio: false,
                        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => `${col}: ${ctx.parsed.y}` } } },
                        scales: { x: { ticks: { autoSkip: true, maxTicksLimit: 6 } } }
                    }
                });
                activeCharts.push(chart);
            });
        }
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
                    currentRows = await mod.parquetReadObjects({ file: await file.arrayBuffer(), rowStart: 0, rowEnd: 100 });
                    renderStats(currentRows); renderTable(currentRows); renderGraphs(currentRows);
                } else if (ext === "json" || ext === "txt") {
                    ui.jsonSection.style.display = 'block';
                    const text = await file.text();
                    try { ui.jsonViewer.innerHTML = syntaxHighlight(JSON.parse(text)); } catch(e) { ui.jsonViewer.textContent = text; }
                }
            };
            ui.fileList.appendChild(btn);
        });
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