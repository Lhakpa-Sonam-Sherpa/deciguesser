/* Deciguesser — Supabase-backed private training page.
 * The database is the source of truth. This file deliberately does not store
 * the number history or model weights in localStorage.
 */

(() => {
  'use strict';

  const SUPABASE_URL = 'https://uirrotacpzdxwfyfxmwl.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_H5_nJFZQvcGbd73KDS36_w_yD7BLIoJ';
  const MODEL_VERSION = 'softmax-regression-v1';
  const PAGE_SIZE = 1000;

  const $ = (id) => document.getElementById(id);
  const authPanel = $('authPanel');
  const appPanel = $('appPanel');
  const authForm = $('authForm');
  const emailEl = $('email');
  const authMessageEl = $('authMessage');
  const accountLabelEl = $('accountLabel');
  const signOutBtn = $('signOut');
  const statsEl = $('stats');
  const entryForm = $('entryForm');
  const inputEl = $('input');
  const submitBtn = $('submit');
  const syncStatusEl = $('syncStatus');
  const resultEl = $('result');
  const recoveryPanel = $('recoveryPanel');
  const recoveryMessageEl = $('recoveryMessage');
  const retrySaveBtn = $('retrySave');
  const reloadDataBtn = $('reloadData');
  const exportBackupBtn = $('exportBackup');

  const state = {
    W: makeMatrix(10, 10, 0),
    b: new Array(10).fill(0),
    history: [],
    correct: 0,
    predictions: 0
  };

  let supabaseClient = null;
  let currentUser = null;
  let lastPosition = 0;
  let isLoading = false;
  let isSaving = false;
  let restoreInputFocusAfterSave = false;
  let pendingOperation = null;
  let loadedUserId = null;

  function makeMatrix(rows, cols, value) {
    return Array.from({ length: rows }, () => new Array(cols).fill(value));
  }

  function cloneModelState(source) {
    return {
      W: source.W.map((row) => row.slice()),
      b: source.b.slice(),
      history: source.history.slice(),
      correct: source.correct,
      predictions: source.predictions
    };
  }

  function isValidMatrix(matrix) {
    return Array.isArray(matrix) && matrix.length === 10 &&
      matrix.every((row) => Array.isArray(row) && row.length === 10 && row.every(Number.isFinite));
  }

  function isValidVector(vector) {
    return Array.isArray(vector) && vector.length === 10 && vector.every(Number.isFinite);
  }

  function softmax(logits) {
    const max = Math.max(...logits);
    const exps = logits.map((value) => Math.exp(value - max));
    const sum = exps.reduce((total, value) => total + value, 0);
    if (!Number.isFinite(sum) || sum <= 0) throw new Error('The model produced invalid probabilities.');
    return exps.map((value) => value / sum);
  }

  function predictNext(modelState, previousDigit) {
    const logits = modelState.W[previousDigit].map((weight, index) => weight + modelState.b[index]);
    return softmax(logits);
  }

  function argmax(values) {
    let best = 0;
    for (let index = 1; index < values.length; index += 1) {
      if (values[index] > values[best]) best = index;
    }
    return best;
  }

  function updateModel(modelState, previousDigit, actualDigit, probabilities, learningRate = 0.1) {
    for (let index = 0; index < 10; index += 1) {
      const gradient = probabilities[index] - (index === actualDigit ? 1 : 0);
      modelState.W[previousDigit][index] -= learningRate * gradient;
      modelState.b[index] -= learningRate * gradient;
    }
  }

  function setMessage(element, message, type = '') {
    element.textContent = message;
    element.dataset.state = type;
  }

  function setBusy(busy) {
    isSaving = busy;
    submitBtn.disabled = busy || !currentUser || isLoading || Boolean(pendingOperation);
    inputEl.disabled = busy || isLoading || Boolean(pendingOperation);
    retrySaveBtn.disabled = busy;
  }

  function updateUI() {
    statsEl.textContent = `Numbers saved: ${state.history.length}`;
    submitBtn.disabled = !currentUser || isLoading || isSaving || Boolean(pendingOperation);
    inputEl.disabled = isLoading || isSaving || Boolean(pendingOperation);
  }

  function showAuthentication(message = '') {
    authPanel.hidden = false;
    appPanel.hidden = true;
    authMessageEl.textContent = message;
    accountLabelEl.textContent = '';
    currentUser = null;
    loadedUserId = null;
    submitBtn.disabled = true;
  }

  function showApplication(user) {
    authPanel.hidden = true;
    appPanel.hidden = false;
    accountLabelEl.textContent = `Signed in as ${user.email || 'owner'}`;
  }

  async function fetchAllEntries() {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabaseClient
        .from('number_entries')
        .select('position,digit,entered_at')
        .order('position', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw new Error(`Could not load number history: ${error.message}`);
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
    return rows;
  }

  async function fetchLatestCheckpoint() {
    const { data, error } = await supabaseClient
      .from('model_checkpoints')
      .select('model_version,weights,biases,correct_count,prediction_count,trained_through_position,created_at')
      .order('trained_through_position', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(`Could not load the model checkpoint: ${error.message}`);
    return data;
  }

  async function loadStateFromDatabase() {
    if (!currentUser) throw new Error('You must be signed in to load the private dataset.');

    isLoading = true;
    pendingOperation = null;
    recoveryPanel.hidden = true;
    setBusy(true);
    setMessage(syncStatusEl, 'Loading your private dataset…');

    try {
      const [entries, checkpoint] = await Promise.all([
        fetchAllEntries(),
        fetchLatestCheckpoint()
      ]);

      // The migrated rows are owned by the account that accepted the invitation.
      // A different authenticated account sees no rows because of Row Level Security.
      if (entries.length === 0) {
        throw new Error('No dataset is visible to this account. Sign out and use the owner email that imported the original numbers.');
      }
      if (!checkpoint) {
        throw new Error('Number history exists, but no model checkpoint was found. The application has been paused to protect your data.');
      }

      let previousPosition = 0;
      const history = entries.map((row) => {
        const position = Number(row.position);
        const digit = Number(row.digit);
        if (!Number.isSafeInteger(position) || position <= previousPosition) {
          throw new Error('The saved sequence positions are invalid or out of order. No changes were made.');
        }
        if (!Number.isInteger(digit) || digit < 0 || digit > 9) {
          throw new Error('The database contains an invalid digit. No changes were made.');
        }
        previousPosition = position;
        return digit;
      });

      if (!isValidMatrix(checkpoint.weights) || !isValidVector(checkpoint.biases)) {
        throw new Error('The saved model weights or biases have an unexpected format. No changes were made.');
      }

      const correct = Number(checkpoint.correct_count);
      const predictions = Number(checkpoint.prediction_count);
      const trainedThrough = Number(checkpoint.trained_through_position);
      if (!Number.isInteger(correct) || !Number.isInteger(predictions) || correct < 0 || predictions < 0 || correct > predictions) {
        throw new Error('The saved model counters are invalid. No changes were made.');
      }
      if (trainedThrough !== previousPosition) {
        throw new Error('The latest model checkpoint does not match the newest saved number. The application has been paused to prevent overwriting newer data.');
      }

      state.W = checkpoint.weights.map((row) => row.map(Number));
      state.b = checkpoint.biases.map(Number);
      state.history = history;
      state.correct = correct;
      state.predictions = predictions;
      lastPosition = previousPosition;
      loadedUserId = currentUser.id;

      updateUI();
      setMessage(syncStatusEl, 'Connected · your saved data is up to date.');
      resultEl.textContent = '';
    } finally {
      isLoading = false;
      setBusy(false);
      updateUI();
    }
  }

  async function handleSession(session) {
    const user = session && session.user ? session.user : null;
    if (!user) {
      currentUser = null;
      showAuthentication();
      return;
    }

    currentUser = user;
    showApplication(user);
    if (loadedUserId === user.id || isLoading) return;

    try {
      await loadStateFromDatabase();
    } catch (error) {
      setMessage(syncStatusEl, error.message, 'error');
      submitBtn.disabled = true;
      inputEl.disabled = true;
    }
  }

  async function sendSignInLink(event) {
    event.preventDefault();
    const email = emailEl.value.trim();
    if (!email) return;

    const button = $('sendLink');
    button.disabled = true;
    setMessage(authMessageEl, 'Sending sign-in link…');

    try {
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      const { error } = await supabaseClient.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: redirectTo,
          shouldCreateUser: false
        }
      });
      if (error) throw error;
      setMessage(authMessageEl, 'Sign-in link sent. Open it in this browser to access your private dataset.', 'success');
    } catch (error) {
      setMessage(authMessageEl, `Could not send sign-in link: ${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function makePendingOperation(digit) {
    const draft = cloneModelState(state);
    let predictionEvent = null;

    if (draft.history.length > 0) {
      const previousDigit = draft.history[draft.history.length - 1];
      const probabilities = predictNext(draft, previousDigit);
      const predictedDigit = argmax(probabilities);
      const wasCorrect = predictedDigit === digit;

      draft.predictions += 1;
      if (wasCorrect) draft.correct += 1;
      updateModel(draft, previousDigit, digit, probabilities);

      predictionEvent = {
        previousDigit,
        predictedDigit,
        probabilities,
        wasCorrect
      };
    }

    draft.history.push(digit);
    return {
      id: crypto.randomUUID(),
      digit,
      expectedLastPosition: lastPosition,
      draft,
      predictionEvent
    };
  }

  async function persistPendingOperation() {
    if (!pendingOperation || isSaving) return;
    if (!currentUser) {
      setMessage(resultEl, 'Your sign-in session has expired. Sign in again before saving.', 'error');
      return;
    }

    setBusy(true);
    recoveryPanel.hidden = true;
    resultEl.textContent = '';
    setMessage(syncStatusEl, 'Saving securely…');

    const operation = pendingOperation;
    const event = operation.predictionEvent;

    try {
      const { data, error } = await supabaseClient.rpc('append_deciguesser_entry', {
        p_digit: operation.digit,
        p_expected_last_position: operation.expectedLastPosition,
        p_client_entry_id: operation.id,
        p_model_version: MODEL_VERSION,
        p_weights: operation.draft.W,
        p_biases: operation.draft.b,
        p_correct: operation.draft.correct,
        p_predictions: operation.draft.predictions,
        p_predicted_digit: event ? event.predictedDigit : null,
        p_probabilities: event ? event.probabilities : null
      });

      if (error) throw error;
      if (!data || !Number.isSafeInteger(Number(data.position))) {
        throw new Error('The database response could not be verified. Reload from the database before entering another number.');
      }

      state.W = operation.draft.W;
      state.b = operation.draft.b;
      state.history = operation.draft.history;
      state.correct = operation.draft.correct;
      state.predictions = operation.draft.predictions;
      lastPosition = Number(data.position);
      pendingOperation = null;
      inputEl.value = '';
      recoveryPanel.hidden = true;
      setMessage(syncStatusEl, 'Saved securely · database is up to date.', 'success');
      resultEl.textContent = '';
      updateUI();
    } catch (error) {
      recoveryPanel.hidden = false;
      recoveryMessageEl.textContent = `Save could not be confirmed: ${error.message}. Retry uses the same request ID, so it cannot create a duplicate. If the issue persists, reload from the database before continuing.`;
      setMessage(syncStatusEl, 'Save needs attention.', 'error');
      retrySaveBtn.hidden = false;
      submitBtn.disabled = true;
      inputEl.disabled = true;
    } finally {
      const shouldRestoreInputFocus = !pendingOperation && restoreInputFocusAfterSave;
      restoreInputFocusAfterSave = false;
      isSaving = false;
      setBusy(false);

      // setBusy(false) re-enables the input. Focus it only after that happens.
      // requestAnimationFrame lets the browser apply the enabled state first.
      if (shouldRestoreInputFocus && !inputEl.disabled) {
        requestAnimationFrame(() => {
          if (!inputEl.disabled && !appPanel.hidden) {
            inputEl.focus({ preventScroll: true });
          }
        });
      }
    }
  }

  async function submitNumber(event) {
    event.preventDefault();
    if (!currentUser || isLoading || isSaving || pendingOperation) return;

    const rawValue = inputEl.value.trim();
    const digit = Number(rawValue);
    if (rawValue === '' || !Number.isInteger(digit) || digit < 0 || digit > 9) {
      setMessage(resultEl, 'Enter one whole digit from 0 to 9.', 'error');
      return;
    }

    resultEl.textContent = '';
    // Enter in the input or clicking Submit should return the cursor to the
    // number field after a successful database save.
    restoreInputFocusAfterSave =
      document.activeElement === inputEl || document.activeElement === submitBtn;

    try {
      pendingOperation = makePendingOperation(digit);
      await persistPendingOperation();
    } catch (error) {
      pendingOperation = null;
      restoreInputFocusAfterSave = false;
      setMessage(resultEl, `Could not prepare this entry: ${error.message}`, 'error');
      setBusy(false);
    }
  }

  async function reloadFromDatabase() {
    if (!currentUser || isLoading || isSaving) return;
    const enteredValue = inputEl.value;
    pendingOperation = null;
    try {
      await loadStateFromDatabase();
      inputEl.value = enteredValue;
      recoveryPanel.hidden = true;
      setMessage(syncStatusEl, 'Reloaded from the database. Check the number field before continuing.', 'success');
      inputEl.disabled = false;
      submitBtn.disabled = false;
    } catch (error) {
      setMessage(syncStatusEl, error.message, 'error');
      submitBtn.disabled = true;
      inputEl.disabled = true;
    }
  }

  function exportBackup() {
    const backup = {
      format: 'deciguesser-state-v2',
      exportedAt: new Date().toISOString(),
      lastPosition,
      W: state.W,
      b: state.b,
      history: state.history,
      correct: state.correct,
      predictions: state.predictions
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `deciguesser-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(syncStatusEl, 'Backup exported. Keep a copy somewhere separate from this device.', 'success');
  }

  async function signOut() {
    signOutBtn.disabled = true;
    const { error } = await supabaseClient.auth.signOut();
    signOutBtn.disabled = false;
    if (error) setMessage(syncStatusEl, `Could not sign out: ${error.message}`, 'error');
  }

  async function initialize() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      showAuthentication('The Supabase client library did not load. Check your internet connection and refresh.');
      return;
    }

    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      }
    });

    authForm.addEventListener('submit', sendSignInLink);
    entryForm.addEventListener('submit', submitNumber);
    retrySaveBtn.addEventListener('click', persistPendingOperation);
    reloadDataBtn.addEventListener('click', reloadFromDatabase);
    exportBackupBtn.addEventListener('click', exportBackup);
    signOutBtn.addEventListener('click', signOut);

    // If the user deliberately interacts elsewhere while a save is pending,
    // don't steal focus back when the request finishes.
    document.addEventListener('pointerdown', (event) => {
      if (isSaving && !entryForm.contains(event.target)) {
        restoreInputFocusAfterSave = false;
      }
    });

    supabaseClient.auth.onAuthStateChange((_event, session) => {
      // Defer work out of the auth callback to avoid blocking Supabase's lock.
      setTimeout(() => handleSession(session), 0);
    });

    const { data, error } = await supabaseClient.auth.getSession();
    if (error) {
      showAuthentication(`Could not read your sign-in session: ${error.message}`);
      return;
    }
    await handleSession(data.session);
  }

  initialize().catch((error) => {
    showAuthentication(`Deciguesser could not start: ${error.message}`);
  });
})();
