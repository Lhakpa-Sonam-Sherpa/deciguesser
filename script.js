// ─────────────────────────────────────────────────────────────
// THE MODEL
// Online softmax regression with 10 classes (0-9).
// We keep a 10x10 weight table W and 10 biases b. For a previous
// number `prev`, raw scores for each possible next number i are:
//     score(i) = W[prev][i] + b[i]
// Softmax turns scores into probabilities that sum to 1.
// After each new number you enter, we nudge the weights so the
// correct answer becomes slightly more likely next time.
// ─────────────────────────────────────────────────────────────

function makeMatrix(rows, cols, value) {
  return Array.from({ length: rows }, () => new Array(cols).fill(value));
}

const state = {
  W: makeMatrix(10, 10, 0),        // weight table (prev number -> next number scores)
  b: new Array(10).fill(0),        // bias, one per possible next number
  history: [],                     // every number you've entered (0..9)
  correct: 0,                      // how many predictions were right
  predictions: 0,                  // how many predictions were made
};

// Softmax: turns raw scores into probabilities (0..1, sum = 1)
function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map((z) => Math.exp(z - max));
  const sum = exps.reduce((a, c) => a + c, 0);
  return exps.map((e) => e / sum);
}

// Predict the next number given the previous one (both 0..9)
function predictNext(prev) {
  const logits = state.W[prev].map((w, i) => w + state.b[i]);
  return softmax(logits);
}

function argmax(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[best]) best = i;
  return best;
}

// One gradient-descent step after seeing the actual answer.
function update(prev, actual, lr = 0.1) {
  const probs = predictNext(prev);
  for (let i = 0; i < 10; i++) {
    const grad = probs[i] - (i === actual ? 1 : 0);
    state.W[prev][i] -= lr * grad;
    state.b[i] -= lr * grad;
  }
}

// ─────────────────────────────────────────────────────────────
// PERSISTENCE (localStorage — survives page reloads)
// ─────────────────────────────────────────────────────────────

const STORAGE_KEY = 'deciguesser-state-v2';

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save state:', e);
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) Object.assign(state, JSON.parse(raw));
  } catch (e) {
    console.warn('Could not load state:', e);
  }
}

// ─────────────────────────────────────────────────────────────
// UI
// ─────────────────────────────────────────────────────────────

const inputEl = document.getElementById('input');
const submitBtn = document.getElementById('submit');
const resetBtn = document.getElementById('reset');
const statsEl = document.getElementById('stats');
const predictionEl = document.getElementById('prediction');
const resultEl = document.getElementById('result');

function updateUI() {
  const n = state.history.length;
  const acc = state.predictions > 0
    ? ((state.correct / state.predictions) * 100).toFixed(1) + '%'
    : '—';
  statsEl.textContent =
    `Recorded: ${n}  ·  Predictions: ${state.predictions}  ·  ` +
    `Correct: ${state.correct}  ·  Accuracy: ${acc}`;

  if (state.history.length === 0) {
    predictionEl.textContent = 'Make your first entry — no guess yet.';
  } else {
    const prev = state.history[state.history.length - 1];
    const probs = predictNext(prev);
    const guess = argmax(probs);
    const conf = (Math.max(...probs) * 100).toFixed(1);
    predictionEl.textContent =
      `I'm guessing your next number will be ${guess} (${conf}% confidence)`;
  }
}

function submit() {
  const val = parseInt(inputEl.value, 10);
  if (isNaN(val) || val < 0 || val > 9) {
    resultEl.textContent = 'Please enter a number from 0 to 9.';
    resultEl.className = 'result';
    return;
  }

  const actual = val; // 0..9 maps directly to array index

  if (state.history.length === 0) {
    state.history.push(actual);
    resultEl.textContent = `Recorded ${val}. Now I can start predicting.`;
    resultEl.className = 'result';
  } else {
    const prev = state.history[state.history.length - 1];
    const probs = predictNext(prev);
    const guess = argmax(probs);
    const correct = guess === val;

    state.predictions++;
    if (correct) state.correct++;

    resultEl.textContent = correct
      ? `I guessed ${guess}. You entered ${val}. ✓ Correct!`
      : `I guessed ${guess}. You entered ${val}. ✗ Failed`;
    resultEl.className = 'result ' + (correct ? 'correct' : 'failed');

    update(prev, actual);
    state.history.push(actual);
  }

  save();
  updateUI();
  inputEl.value = '';
  inputEl.focus();
}

function reset() {
  if (!confirm('Erase all recorded numbers and reset the model?')) return;
  state.W = makeMatrix(10, 10, 0);
  state.b = new Array(10).fill(0);
  state.history = [];
  state.correct = 0;
  state.predictions = 0;
  save();
  updateUI();
  resultEl.textContent = '';
  resultEl.className = 'result';
  inputEl.focus();
}

// ─────────────────────────────────────────────────────────────
// WIRE UP
// ─────────────────────────────────────────────────────────────

load();
updateUI();

submitBtn.addEventListener('click', submit);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submit();
});
resetBtn.addEventListener('click', reset);