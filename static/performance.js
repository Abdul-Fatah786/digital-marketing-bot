(async () => {
  const fmt = (n, d=3) => Number(n).toFixed(d);
  const pct = (n, d=1) => (Number(n) * 100).toFixed(d) + '%';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  try {
    const res = await fetch('/api/metrics');
    if (!res.ok) throw new Error('Could not load metrics');
    const m = await res.json();

    document.getElementById('mBest').textContent = m.best_model || '—';
    const tuned = m.tuned || {};
    document.getElementById('mAcc').textContent = fmt(tuned.accuracy ?? 0);
    document.getElementById('mRecall').textContent = fmt(tuned.recall ?? 0);
    document.getElementById('mF1').textContent = fmt(tuned.f1 ?? 0);
    document.getElementById('mBase').textContent = fmt(m.baseline_accuracy ?? 0);
    document.getElementById('mSplit').textContent = `${m.test_size ?? '—'} / ${m.train_size ?? '—'}`;

    // model table
    const tbody = document.getElementById('modelTableBody');
    const models = m.models || {};
    const names = Object.keys(models);
    if (!names.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="7">No model metrics found.</td></tr>';
    } else {
      tbody.innerHTML = names.map(name => {
        const r = models[name];
        const isBest = name === m.best_model;
        return `<tr${isBest ? ' style="background:#FAFAFF;"' : ''}>
          <td style="font-weight:${isBest ? 600 : 400};color:${isBest ? '#3730A3' : 'inherit'}">${esc(name)}${isBest ? ' <span style="color:#6A6A66;font-weight:500">(selected)</span>' : ''}</td>
          <td class="mono">${fmt(r.cv_auc)}</td>
          <td class="mono">${fmt(r.accuracy)}</td>
          <td class="mono">${fmt(r.precision)}</td>
          <td class="mono">${fmt(r.recall)}</td>
          <td class="mono">${fmt(r.f1)}</td>
          <td class="mono">${fmt(r.auc)}</td>
        </tr>`;
      }).join('');
    }

    // tuned params
    const params = (tuned.best_params) || {};
    const paramEl = document.getElementById('tunedParams');
    const entries = Object.entries(params);
    if (!entries.length) {
      paramEl.textContent = 'No tuned parameters recorded.';
    } else {
      paramEl.innerHTML = entries.map(([k, v]) => `
        <div class="param-item"><span class="param-k">${esc(k)}</span><span class="param-v">${esc(String(v))}</span></div>
      `).join('');
    }

    // confusion matrix
    const cm = m.confusion_matrix || [[0,0],[0,0]];
    const cmEl = document.getElementById('confusionWrap');
    cmEl.innerHTML = `
      <table class="cm-table" aria-label="Confusion matrix">
        <tr>
          <th class="cm-corner"></th>
          <th>Predicted: No</th>
          <th>Predicted: Buy</th>
        </tr>
        <tr>
          <th class="cm-label">Actual: No</th>
          <td style="background:#F7FAF8;">${cm[0][0]}</td>
          <td>${cm[0][1]}</td>
        </tr>
        <tr>
          <th class="cm-label">Actual: Buy</th>
          <td>${cm[1][0]}</td>
          <td style="background:#F4F5FF;">${cm[1][1]}</td>
        </tr>
      </table>
      <p class="cm-note">Rows are actual labels, columns are predicted labels. Values from the held-out test set.</p>
    `;

    // budget sim
    const sim = m.budget_simulation || [];
    const simBody = document.getElementById('budgetSimBody');
    if (!sim.length) {
      simBody.innerHTML = '<tr class="empty-row"><td colspan="3">No simulation data found.</td></tr>';
    } else {
      simBody.innerHTML = sim.map(r => `
        <tr>
          <td class="mono">${(r.share * 100).toFixed(0)}%</td>
          <td class="mono">${pct(r.buyers_reached, 1)}</td>
          <td class="mono">${(r.budget_saved * 100).toFixed(0)}%</td>
        </tr>
      `).join('');
    }

  } catch (e) {
    document.getElementById('modelTableBody').innerHTML =
      `<tr class="empty-row"><td colspan="7">Could not load metrics. Run <code>train.py</code> to generate charts/metrics.json.</td></tr>`;
    document.getElementById('tunedParams').textContent = 'Metrics unavailable.';
    document.getElementById('confusionWrap').textContent = 'Metrics unavailable.';
    document.getElementById('budgetSimBody').innerHTML = '<tr class="empty-row"><td colspan="3">Metrics unavailable.</td></tr>';
  }
})();
