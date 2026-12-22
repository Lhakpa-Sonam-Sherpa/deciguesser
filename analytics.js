/* Deciguesser Analytics
 * Read-only dashboard. Requires the same authenticated Supabase owner session
 * used by the training page. No database writes are performed here.
 */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://uirrotacpzdxwfyfxmwl.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_H5_nJFZQvcGbd73KDS36_w_yD7BLIoJ';
  const PAGE_SIZE = 1000;
  const $ = (id) => document.getElementById(id);

  const accessPanel = $('accessPanel');
  const dashboard = $('dashboard');
  const errorPanel = $('errorPanel');
  const connectionStatus = $('connectionStatus');
  const accessMessage = $('accessMessage');
  const refreshButton = $('refreshButton');
  const signOutButton = $('signOutButton');
  const retryButton = $('retryButton');
  const scopeSelect = $('scopeSelect');

  let client;
  let allEntries = [];
  let predictionEvents = [];
  let currentUser = null;
  let loading = false;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
  }

  function formatNumber(value) {
    return Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function formatPercent(value, digits = 1) {
    return `${(value * 100).toFixed(digits)}%`;
  }

  function showAccess(message) {
    accessPanel.hidden = false;
    dashboard.hidden = true;
    errorPanel.hidden = true;
    signOutButton.hidden = true;
    refreshButton.disabled = true;
    accessMessage.textContent = message || 'Sign in to Deciguesser on the training page first. Then return here and refresh this page.';
  }

  function showError(error) {
    dashboard.hidden = true;
    accessPanel.hidden = true;
    errorPanel.hidden = false;
    $('errorMessage').textContent = error && error.message ? error.message : String(error);
    refreshButton.disabled = false;
  }

  function setLoading(value) {
    loading = value;
    refreshButton.disabled = value || !currentUser;
    refreshButton.textContent = value ? 'Refreshing…' : 'Refresh data';
    if (value) connectionStatus.textContent = 'Loading your private sequence…';
  }

  async function fetchAllRows(table, select, orderColumn) {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from(table)
        .select(select)
        .order(orderColumn, { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Could not read ${table}: ${error.message}`);
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
    return rows;
  }

  function validateEntries(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('No number history is visible to this account. Sign in with the owner account that imported your original sequence.');
    }

    let previousPosition = 0;
    return rows.map((row) => {
      const position = Number(row.position);
      const digit = Number(row.digit);
      if (!Number.isSafeInteger(position) || position <= previousPosition) {
        throw new Error('The saved sequence positions are invalid or out of order. Analytics has stopped to avoid showing misleading results.');
      }
      if (!Number.isInteger(digit) || digit < 0 || digit > 9) {
        throw new Error(`Invalid digit found at sequence position ${position}.`);
      }
      previousPosition = position;
      return {
        position,
        digit,
        enteredAt: row.entered_at || null,
        imported: Boolean(row.imported)
      };
    });
  }

  function validateEvents(rows, entries) {
    const byPosition = new Map(entries.map((entry) => [entry.position, entry.digit]));
    return (rows || []).map((row) => {
      const position = Number(row.sequence_position);
      const previousDigit = Number(row.previous_digit);
      const actualDigit = Number(row.actual_digit);
      const predictedDigit = Number(row.predicted_digit);
      const probabilities = Array.isArray(row.probabilities) ? row.probabilities.map(Number) : [];

      if (!Number.isSafeInteger(position) || position < 2) return null;
      if (![previousDigit, actualDigit, predictedDigit].every((n) => Number.isInteger(n) && n >= 0 && n <= 9)) return null;
      if (probabilities.length !== 10 || probabilities.some((p) => !Number.isFinite(p) || p < 0 || p > 1)) return null;
      if (byPosition.get(position) !== actualDigit || byPosition.get(position - 1) !== previousDigit) return null;

      return {
        position,
        previousDigit,
        actualDigit,
        predictedDigit,
        probabilities,
        wasCorrect: predictedDigit === actualDigit,
        modelVersion: String(row.model_version || 'unknown')
      };
    }).filter(Boolean);
  }

  async function loadDashboardData() {
    if (!currentUser || loading) return;
    setLoading(true);
    try {
      const [entryRows, eventRows] = await Promise.all([
        fetchAllRows('number_entries', 'position,digit,entered_at,imported', 'position'),
        fetchAllRows('prediction_events', 'sequence_position,previous_digit,actual_digit,predicted_digit,probabilities,was_correct,model_version', 'sequence_position')
      ]);

      allEntries = validateEntries(entryRows);
      predictionEvents = validateEvents(eventRows, allEntries);

      const invalidEventCount = eventRows.length - predictionEvents.length;
      if (invalidEventCount > 0) {
        console.warn(`${invalidEventCount} prediction event(s) were omitted because their values did not match the saved sequence.`);
      }

      accessPanel.hidden = true;
      errorPanel.hidden = true;
      dashboard.hidden = false;
      signOutButton.hidden = false;
      refreshButton.disabled = false;
      connectionStatus.textContent = `Connected · read-only access · ${currentUser.email || 'owner account'}`;
      renderDashboard();
      $('lastUpdated').textContent = `Updated ${new Date().toLocaleString()}`;
    } catch (error) {
      showError(error);
    } finally {
      setLoading(false);
    }
  }

  function getSelectedEntries() {
    const raw = scopeSelect.value;
    const limit = raw === 'all' ? allEntries.length : Number(raw);
    return allEntries.slice(Math.max(0, allEntries.length - limit));
  }

  function getFrequency(entries) {
    const counts = Array(10).fill(0);
    for (const entry of entries) counts[entry.digit] += 1;
    return counts;
  }

  function getTransitions(entries) {
    const matrix = Array.from({ length: 10 }, () => Array(10).fill(0));
    for (let i = 1; i < entries.length; i += 1) {
      matrix[entries[i - 1].digit][entries[i].digit] += 1;
    }
    return matrix;
  }

  function getNgrams(entries, size) {
    const counts = new Map();
    for (let i = 0; i <= entries.length - size; i += 1) {
      const key = entries.slice(i, i + size).map((item) => item.digit).join('');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([pattern, count]) => ({ pattern, count }))
      .sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern))
      .slice(0, 8);
  }

  function getRunStats(entries) {
    if (!entries.length) return { currentDigit: null, currentLength: 0, longestDigit: null, longestLength: 0 };
    let currentDigit = entries[0].digit;
    let currentLength = 1;
    let longestDigit = currentDigit;
    let longestLength = 1;
    for (let i = 1; i < entries.length; i += 1) {
      if (entries[i].digit === entries[i - 1].digit) currentLength += 1;
      else { currentDigit = entries[i].digit; currentLength = 1; }
      if (currentLength > longestLength) {
        longestLength = currentLength;
        longestDigit = currentDigit;
      }
    }
    return { currentDigit, currentLength, longestDigit, longestLength };
  }

  function getRecency(entries, counts) {
    const positions = Array.from({ length: 10 }, () => []);
    entries.forEach((entry, index) => positions[entry.digit].push(index));
    return positions.map((indexes, digit) => {
      const last = indexes.length ? indexes[indexes.length - 1] : -1;
      const gaps = indexes.slice(1).map((value, i) => value - indexes[i]);
      const meanGap = gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : null;
      return {
        digit,
        count: counts[digit],
        lastSeen: last < 0 ? null : entries.length - 1 - last,
        meanGap
      };
    });
  }

  function getEntropy(counts, total) {
    if (!total) return 0;
    return counts.reduce((sum, count) => {
      if (!count) return sum;
      const p = count / total;
      return sum - p * Math.log2(p);
    }, 0);
  }

  function renderFrequency(entries, counts) {
    const total = entries.length;
    const max = Math.max(1, ...counts);
    $('frequencyChart').innerHTML = counts.map((count, digit) => {
      const share = total ? count / total : 0;
      return `<div class="frequency-row">
        <span class="frequency-digit">${digit}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${(count / max) * 100}%"></span></span>
        <span class="frequency-value">${count} · ${formatPercent(share)}</span>
      </div>`;
    }).join('');
    $('frequencyTotal').textContent = `${formatNumber(total)} observations`;

    const ranked = counts.map((count, digit) => ({ digit, count })).sort((a, b) => b.count - a.count || a.digit - b.digit);
    const most = ranked[0];
    const least = ranked.filter((item) => item.count === ranked[ranked.length - 1].count);
    $('frequencyHighlights').innerHTML = `
      <span class="highlight-chip">Most frequent: <strong>${most.digit}</strong> (${most.count})</span>
      <span class="highlight-chip">Least frequent: <strong>${least.map((item) => item.digit).join(', ')}</strong> (${least[0].count})</span>
    `;
  }

  function renderTransitionMatrix(matrix, entries) {
    const max = Math.max(1, ...matrix.flat());
    const header = `<thead><tr><th class="axis-label">After ↓ / Next →</th>${Array.from({ length: 10 }, (_, digit) => `<th>${digit}</th>`).join('')}</tr></thead>`;
    const body = matrix.map((row, prev) => {
      const cells = row.map((count, next) => {
        const heat = count ? (0.08 + (count / max) * 0.55).toFixed(3) : '0.025';
        const rowTotal = row.reduce((sum, value) => sum + value, 0);
        const pct = rowTotal ? formatPercent(count / rowTotal) : '—';
        return `<td style="--heat:${heat}" title="${prev} followed by ${next}: ${count} times (${pct} of transitions after ${prev})">${count || '·'}</td>`;
      }).join('');
      return `<tr><th class="axis-label">${prev}</th>${cells}</tr>`;
    }).join('');
    $('transitionMatrix').innerHTML = `${header}<tbody>${body}</tbody>`;
    $('transitionTotal').textContent = `${Math.max(0, entries.length - 1)} adjacent pairs`;
  }

  function renderNgrams(targetId, items, emptyMessage) {
    const target = $(targetId);
    if (!items.length) {
      target.innerHTML = `<li class="empty-state">${escapeHtml(emptyMessage)}</li>`;
      return;
    }
    target.innerHTML = items.map((item) => `<li><code>${escapeHtml(item.pattern)}</code><span class="rank-count">${item.count}×</span></li>`).join('');
  }

  function renderRecency(entries, counts) {
    const stats = getRunStats(entries);
    $('currentRun').textContent = stats.currentDigit === null ? '—' : `${stats.currentDigit} × ${stats.currentLength}`;
    $('longestRun').textContent = stats.longestDigit === null ? '—' : `${stats.longestDigit} × ${stats.longestLength}`;

    const rows = getRecency(entries, counts).map((item) => `
      <tr>
        <td><strong>${item.digit}</strong></td>
        <td>${item.count}</td>
        <td>${entries.length ? formatPercent(item.count / entries.length) : '—'}</td>
        <td>${item.lastSeen === null ? 'Never' : item.lastSeen === 0 ? 'Latest' : `${item.lastSeen} ago`}</td>
        <td>${item.meanGap === null ? '—' : item.meanGap.toFixed(1)}</td>
      </tr>`).join('');
    $('recencyBody').innerHTML = rows;
  }

  function argmax(values) {
    let best = 0;
    for (let i = 1; i < values.length; i += 1) if (values[i] > values[best]) best = i;
    return best;
  }

  function prefixFrequencyPrediction(prefix) {
    const counts = Array(10).fill(0);
    prefix.forEach((entry) => { counts[entry.digit] += 1; });
    return argmax(counts);
  }

  function prefixMarkovPrediction(prefix, previousDigit) {
    const counts = Array(10).fill(0);
    for (let i = 1; i < prefix.length; i += 1) {
      if (prefix[i - 1].digit === previousDigit) counts[prefix[i].digit] += 1;
    }
    return counts.some(Boolean) ? argmax(counts) : prefixFrequencyPrediction(prefix);
  }

  function renderConfusionMatrix(events) {
    const matrix = Array.from({ length: 10 }, () => Array(10).fill(0));
    events.forEach((event) => { matrix[event.predictedDigit][event.actualDigit] += 1; });
    const max = Math.max(1, ...matrix.flat());
    const header = `<thead><tr><th class="axis-label">Pred ↓ / Actual →</th>${Array.from({ length: 10 }, (_, digit) => `<th>${digit}</th>`).join('')}</tr></thead>`;
    const body = matrix.map((row, predicted) => `<tr><th class="axis-label">${predicted}</th>${row.map((count) => {
      const heat = count ? (0.08 + (count / max) * 0.55).toFixed(3) : '0.025';
      return `<td style="--heat:${heat}">${count || '·'}</td>`;
    }).join('')}</tr>`).join('');
    $('confusionMatrix').innerHTML = `${header}<tbody>${body}</tbody>`;
  }

  function renderModelEvaluation() {
    const events = predictionEvents;
    $('eventSample').textContent = `${events.length} recorded event${events.length === 1 ? '' : 's'}`;
    if (!events.length) {
      $('modelMetrics').innerHTML = '<p class="empty-state">No prediction events are available yet.</p>';
      $('modelNotice').textContent = 'The imported historical sequence did not include individual prediction probability records. New entries are being logged for future model evaluation.';
      renderConfusionMatrix([]);
      return;
    }

    let top1 = 0;
    let top3 = 0;
    let logLoss = 0;
    let validLogLoss = 0;
    let frequencyCorrect = 0;
    let markovCorrect = 0;

    for (const event of events) {
      const ranking = event.probabilities.map((probability, digit) => ({ probability, digit }))
        .sort((a, b) => b.probability - a.probability || a.digit - b.digit);
      const predicted = argmax(event.probabilities);
      if (predicted === event.actualDigit) top1 += 1;
      if (ranking.slice(0, 3).some((item) => item.digit === event.actualDigit)) top3 += 1;
      const actualProbability = event.probabilities[event.actualDigit];
      if (Number.isFinite(actualProbability)) {
        logLoss += -Math.log(Math.max(actualProbability, 1e-15));
        validLogLoss += 1;
      }

      const prefix = allEntries.filter((entry) => entry.position < event.position);
      const frequencyGuess = prefixFrequencyPrediction(prefix);
      const markovGuess = prefixMarkovPrediction(prefix, event.previousDigit);
      if (frequencyGuess === event.actualDigit) frequencyCorrect += 1;
      if (markovGuess === event.actualDigit) markovCorrect += 1;
    }

    const n = events.length;
    const metrics = [
      ['Top-1 accuracy', formatPercent(top1 / n)],
      ['Top-3 accuracy', formatPercent(top3 / n)],
      ['Mean log-loss', validLogLoss ? (logLoss / validLogLoss).toFixed(3) : '—'],
      ['Frequency baseline', formatPercent(frequencyCorrect / n)],
      ['Markov baseline', formatPercent(markovCorrect / n)]
    ];
    $('modelMetrics').innerHTML = metrics.map(([label, value]) => `<div class="model-metric"><span>${label}</span><strong>${value}</strong></div>`).join('');
    $('modelNotice').textContent = `These metrics currently use ${n} saved prediction event${n === 1 ? '' : 's'}, not all ${allEntries.length} historical entries. The random-guess reference is 10% Top-1 and 30% Top-3 under a uniform 0–9 assumption. Treat early percentages as descriptive only; a larger sample is needed before drawing conclusions.`;
    renderConfusionMatrix(events);
  }

  function renderDashboard() {
    const entries = getSelectedEntries();
    const counts = getFrequency(entries);
    const transitions = getTransitions(entries);
    const distinct = counts.filter((count) => count > 0).length;
    let repeats = 0;
    for (let i = 1; i < entries.length; i += 1) if (entries[i].digit === entries[i - 1].digit) repeats += 1;
    const repeatDenominator = Math.max(0, entries.length - 1);
    const entropy = getEntropy(counts, entries.length);
    const firstPosition = entries.length ? entries[0].position : 0;
    const lastPosition = entries.length ? entries[entries.length - 1].position : 0;

    $('entryCount').textContent = formatNumber(entries.length);
    $('entryRange').textContent = entries.length ? `Positions ${firstPosition}–${lastPosition}` : 'No entries';
    $('distinctCount').textContent = `${distinct}/10`;
    $('repeatRate').textContent = repeatDenominator ? formatPercent(repeats / repeatDenominator) : '—';
    $('repeatCount').textContent = `${repeats} repeated adjacent selections`;
    $('entropyValue').textContent = entropy.toFixed(3);
    $('dataSubtitle').textContent = `Full dataset: ${formatNumber(allEntries.length)} entries · ${predictionEvents.length} recorded prediction events · ${allEntries.filter((entry) => entry.enteredAt).length} entries with timestamps`;

    renderFrequency(entries, counts);
    renderTransitionMatrix(transitions, entries);
    renderNgrams('topPairs', getNgrams(entries, 2), 'No pairs in this range yet.');
    renderNgrams('topTriples', getNgrams(entries, 3), 'At least three entries are needed.');
    renderRecency(entries, counts);
    renderModelEvaluation();
  }

  async function refresh() {
    if (!currentUser || loading) return;
    await loadDashboardData();
  }

  async function signOut() {
    signOutButton.disabled = true;
    const { error } = await client.auth.signOut();
    signOutButton.disabled = false;
    if (error) showError(new Error(`Could not sign out: ${error.message}`));
    else showAccess('You have signed out. Sign in on the training page to view private analytics.');
  }

  async function initialize() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      showAccess('The Supabase client library did not load. Check your connection and refresh.');
      return;
    }

    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
    });

    refreshButton.addEventListener('click', refresh);
    retryButton.addEventListener('click', refresh);
    signOutButton.addEventListener('click', signOut);
    scopeSelect.addEventListener('change', renderDashboard);

    const { data, error } = await client.auth.getSession();
    if (error) {
      showAccess(`Could not read your sign-in session: ${error.message}`);
      return;
    }
    if (!data.session || !data.session.user) {
      showAccess();
      return;
    }

    currentUser = data.session.user;
    await loadDashboardData();

    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session || !session.user) {
        currentUser = null;
        showAccess('You have signed out. Sign in on the training page to view private analytics.');
      }
    });
  }

  initialize().catch(showError);
})();
