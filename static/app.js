(() => {
  const form = document.getElementById('predictForm');
  const fileInput = document.getElementById('csvFile');
  const fileMeta = document.getElementById('fileMeta');
  const fileDrop = document.getElementById('fileDrop');
  const sampleBtn = document.getElementById('sampleBtn');
  const runBtn = document.getElementById('runBtn');
  const formStatus = document.getElementById('formStatus');
  const errorBox = document.getElementById('errorBox');
  const downloadBtn = document.getElementById('downloadBtn');

  let allResults = [];
  let currentFilter = 'all';
  let sortKey = 'probability';
  let sortDir = 'desc';

  const fmtMoney = (n) => {
    const num = Number(n);
    if (!Number.isFinite(num)) return '—';
    return num.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  };
  const fmtNum = (n) => {
    const num = Number(n);
    if (!Number.isFinite(num)) return '—';
    return num.toLocaleString();
  };
  const fmtPct = (n) => `${Number(n).toFixed(2)}%`;

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.toggle('show', !!msg);
  }

  function setStatus(msg) { formStatus.textContent = msg; }

  function setLoading(loading) {
    runBtn.disabled = loading;
    sampleBtn.disabled = loading;
    runBtn.querySelector('.btn-text').textContent = loading ? 'Analyzing…' : 'Analyze visitors';
  }

  fileInput.addEventListener('change', () => {
    const f = fileInput.files[0];
    if (f) {
      fileMeta.textContent = `${f.name} (${(f.size / 1024).toFixed(1)} KB)`;
      fileMeta.classList.add('has-file');
    } else {
      fileMeta.textContent = 'CSV with session feature columns';
      fileMeta.classList.remove('has-file');
    }
  });

  ['dragenter', 'dragover'].forEach(evt => {
    fileDrop.addEventListener(evt, (e) => { e.preventDefault(); fileDrop.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(evt => {
    fileDrop.addEventListener(evt, (e) => { e.preventDefault(); fileDrop.classList.remove('dragover'); });
  });
  fileDrop.addEventListener('drop', (e) => {
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      fileInput.files = e.dataTransfer.files;
      fileInput.dispatchEvent(new Event('change'));
    }
  });

  sampleBtn.addEventListener('click', async () => {
    showError('');
    setStatus('Loading sample data…');
    setLoading(true);
    try {
      const res = await fetch('/sample');
      if (!res.ok) throw new Error('Could not load sample_visitors.csv');
      const blob = await res.blob();
      const file = new File([blob], 'sample_visitors.csv', { type: 'text/csv' });
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change'));
      setStatus('Sample loaded. Running analysis…');
      await runAnalysis();
    } catch (err) {
      showError(err.message || 'Failed to load sample data.');
      setStatus('Ready.');
    } finally {
      setLoading(false);
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await runAnalysis();
  });

  async function runAnalysis() {
    showError('');
    const file = fileInput.files[0];
    const cost = document.getElementById('costPerVisitor').value;
    const budget = document.getElementById('totalBudget').value;

    if (!file) { showError('Please choose a CSV file first, or use "Try sample data".'); return; }
    if (cost === '' || Number(cost) < 0) { showError('Cost per visitor must be 0 or greater.'); return; }
    if (budget === '' || Number(budget) < 0) { showError('Total ad budget must be 0 or greater.'); return; }

    const fd = new FormData();
    fd.append('file', file);
    fd.append('cost_per_visitor', cost);
    fd.append('total_budget', budget);

    setLoading(true);
    setStatus('Analyzing visitors…');
    try {
      const res = await fetch('/predict', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const d = data.detail;
        let msg = 'Prediction failed.';
        if (typeof d === 'string') msg = d;
        else if (d && typeof d === 'object') {
          msg = d.error || msg;
          if (d.missing_columns) msg += `\nMissing columns: ${d.missing_columns.join(', ')}`;
          if (d.required_columns) msg += `\nRequired columns: ${d.required_columns.join(', ')}`;
          if (d.columns) msg += `\nColumns with invalid values: ${d.columns.join(', ')}`;
          if (d.example_row_numbers) msg += `\nExample CSV row numbers: ${JSON.stringify(d.example_row_numbers)}`;
          if (d.note) msg += `\n${d.note}`;
        }
        throw new Error(msg);
      }
      renderAll(data);
      setStatus(`Analysis complete. ${data.summary.total_visitors} visitors scored.`);
    } catch (err) {
      showError(err.message || 'Something went wrong.');
      setStatus('Analysis failed.');
    } finally {
      setLoading(false);
    }
  }

  function renderAll(data) {
    const s = data.summary;
    allResults = data.results || [];
    document.getElementById('summarySub').textContent =
      `Showing allocation for ${fmtNum(s.total_visitors)} visitors at ${fmtMoney(s.cost_per_visitor)} per visitor.`;

    document.getElementById('statVisitors').textContent = fmtNum(s.total_visitors);
    document.getElementById('statVisitorsDetail').textContent =
      `${fmtNum(s.visitors_targeted)} targeted, ${fmtNum(s.visitors_skipped)} skipped`;

    document.getElementById('statHigh').textContent = fmtNum(s.high_intent);
    const highPct = s.total_visitors ? (s.high_intent / s.total_visitors * 100) : 0;
    document.getElementById('statHighDetail').textContent = `${highPct.toFixed(1)}% of visitors (probability ≥ 50%)`;

    document.getElementById('statSpent').textContent = fmtMoney(s.budget_spent);
    document.getElementById('statSpentDetail').textContent =
      `Covers ${fmtNum(s.visitors_targeted)} visitor${s.visitors_targeted === 1 ? '' : 's'} first`;

    document.getElementById('statSaved').textContent = fmtMoney(s.budget_saved);
    document.getElementById('statSavedDetail').textContent =
      s.budget_saved > 0 ? `Not spent on lower-intent visitors` : `Budget fully allocated`;

    const total = Number(s.total_budget) || 0;
    const spent = Number(s.budget_spent) || 0;
    const saved = Number(s.budget_saved) || 0;
    const spentPct = total > 0 ? Math.min(100, (spent / total) * 100) : 0;
    const savedPct = total > 0 ? Math.min(100 - spentPct, (saved / total) * 100) : 0;
    document.getElementById('barSpent').style.width = spentPct + '%';
    document.getElementById('barSaved').style.width = savedPct + '%';
    document.getElementById('barSpentLabel').textContent = `${fmtMoney(spent)} spent`;
    document.getElementById('barSavedLabel').textContent = `${fmtMoney(saved)} saved`;

    renderChart(s);
    applyFilterAndRender();
    downloadBtn.disabled = allResults.length === 0;
  }

  function renderChart(s) {
    const total = Math.max(1, s.total_visitors || 0);
    const max = Math.max(1, s.high_intent || 0, s.medium_intent || 0, s.low_intent || 0);
    const setBar = (idVal, idBar, val) => {
      document.getElementById(idVal).textContent = fmtNum(val);
      const h = Math.max(6, (val / max) * 170);
      document.getElementById(idBar).style.height = h + 'px';
    };
    setBar('chartValHigh', 'barHigh', s.high_intent || 0);
    setBar('chartValMed', 'barMed', s.medium_intent || 0);
    setBar('chartValLow', 'barLow', s.low_intent || 0);
    document.getElementById('chartEmpty').style.display = 'none';
    document.getElementById('chartBars').classList.add('show');
  }

  function getFiltered() {
    let rows = allResults.slice();
    if (currentFilter === 'targeted') rows = rows.filter(r => r.targeted);
    else if (currentFilter !== 'all') rows = rows.filter(r => r.intent === currentFilter);
    rows.sort((a, b) => {
      let av = a[sortKey], bv = b[sortKey];
      if (typeof av === 'string') { av = av.toLowerCase(); bv = String(bv).toLowerCase(); }
      if (typeof av === 'boolean') { av = av ? 1 : 0; bv = bv ? 1 : 0; }
      if (av < bv) return sortDir === 'asc' ? -1 : 1;
      if (av > bv) return sortDir === 'asc' ? 1 : -1;
      return a.index - b.index;
    });
    return rows;
  }

  function applyFilterAndRender() {
    const rows = getFiltered();
    renderTable(rows);
    document.getElementById('tableCount').textContent = `${fmtNum(rows.length)} visitor${rows.length === 1 ? '' : 's'} shown`;
  }

  function renderTable(rows) {
    const tbody = document.getElementById('resultsBody');
    if (!rows.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="8">No visitors match this filter.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(r => {
      const intentClass = r.intent === 'High' ? 'badge-high' : r.intent === 'Medium' ? 'badge-medium' : 'badge-low';
      const targetClass = r.targeted ? 'badge-yes' : 'badge-no';
      const pct = (r.probability * 100);
      return `<tr>
        <td class="mono">${r.index}</td>
        <td class="prob-cell">
          <div class="prob-bar-wrap">
            <span class="mono" style="min-width:56px">${pct.toFixed(2)}%</span>
            <div class="prob-mini" aria-hidden="true"><div class="prob-mini-fill" style="width:${Math.max(2, pct)}%"></div></div>
          </div>
        </td>
        <td><span class="badge ${intentClass}">${r.intent}</span></td>
        <td><span class="badge ${targetClass}">${r.targeted ? 'Yes' : 'No'}</span></td>
        <td class="mono">${Number(r.PageValues).toFixed(2)}</td>
        <td class="mono">${Number(r.ProductRelated)}</td>
        <td>${escapeHtml(String(r.Month))}</td>
        <td>${escapeHtml(String(r.VisitorType))}</td>
      </tr>`;
    }).join('');
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // sorting
  document.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortKey = key; sortDir = (key === 'probability' || key === 'PageValues' || key === 'ProductRelated') ? 'desc' : 'asc'; }
      document.querySelectorAll('th.sortable').forEach(t => {
        t.classList.remove('sorted-asc', 'sorted-desc');
        const ind = t.querySelector('.sort-indicator');
        if (ind) ind.textContent = '';
      });
      th.classList.add(sortDir === 'asc' ? 'sorted-asc' : 'sorted-desc');
      const ind = th.querySelector('.sort-indicator');
      if (ind) ind.textContent = sortDir === 'asc' ? '↑' : '↓';
      applyFilterAndRender();
    });
  });

  // filters
  document.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      applyFilterAndRender();
    });
  });

  // download
  downloadBtn.addEventListener('click', () => {
    if (!allResults.length) return;
    const rows = getFiltered();
    const header = ['row','probability','intent','targeted','PageValues','ProductRelated','BounceRates','ExitRates','Month','VisitorType'];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([r.index, r.probability, r.intent, r.targeted, r.PageValues, r.ProductRelated, r.BounceRates, r.ExitRates, r.Month, `"${String(r.VisitorType).replace(/"/g,'""')}"`].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'adspend_results.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
})();
