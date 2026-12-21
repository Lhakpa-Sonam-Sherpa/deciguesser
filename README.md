# Deciguesser

Deciguesser is a small experiment that studies patterns in human choices of single digits (0–9). Its training page records a sequence of manually selected digits and updates a lightweight online-learning model after each entry.

**The training page does not reveal the model's prediction while you are choosing a number.** The model evaluates each prediction internally, then learns from the actual digit you submit.

## Current model

The current model is online softmax regression with ten classes. It uses the immediately preceding digit as context:

`score(next digit i) = W[previous digit][i] + b[i]`

A softmax converts the ten scores into probabilities. After a new digit is recorded, one gradient-descent update adjusts the model's weights and biases.

This is intentionally a simple baseline, not a claim that the model can reliably predict an individual person's choices. More advanced sequence features and statistical comparisons will be considered after the dataset and analytics pipeline are established.

## Data and privacy

- Supabase PostgreSQL is the source of truth for the number sequence and model checkpoints.
- Access requires an existing, authenticated owner account. The app requests sign-in with `shouldCreateUser: false`.
- Row Level Security limits reads to rows owned by the authenticated account. The database append function also checks the canonical dataset owner.
- Browser code uses only the Supabase project URL and publishable key. Never put a Supabase secret or `service_role` key in frontend code.
- Number entries are append-only through a database function. Each successful submission, its pre-update prediction record, and the updated model checkpoint are committed atomically.
- The browser stores the authentication session through Supabase Auth, but it does not store the training history or model weights as its source of truth.
- Use **Export backup** regularly and keep an independent copy outside the browser.

Historical entries imported from the original version have their order and digit values preserved. The old version did not save each individual prediction probability vector, so detailed prediction-event analytics begin with new entries recorded after this integration.

## Project files

- `index.html` — training page and owner sign-in interface.
- `script.js` — model logic, Supabase authentication, database loading and append calls.
- `style.css` — main visual styling.
- `supabase-ui.css` — styles for authentication, sync status and recovery controls.
- `supabase_persistence_migration.sql` — additional database objects for atomic append and prediction history.

## Database setup

The initial Supabase schema and one-time import function must already have been applied. For the persistence integration, run `supabase_persistence_migration.sql` in the Supabase SQL Editor.

Then deploy `index.html`, `script.js`, and `supabase-ui.css` to the repository root. Keep `style.css` unless you intentionally redesign the visual theme.

## Safe operation

- Do not manually delete or edit historical rows or model checkpoints.
- The training page intentionally has no Reset button.
- If a save cannot be confirmed, use **Retry save**. The same request ID is reused to make the retry idempotent.
- If the page reports a stale dataset, use **Reload from database** before entering another digit.
- A successful save is confirmed by the database before the page clears the input.

## Planned work

1. Statistical analytics: digit frequency, recency, streaks, transitions and n-gram patterns.
2. Prediction-only page that reads a trained model without accepting training input.
3. Blind middleman challenge mode.
4. Model comparisons against random, frequency and Markov baselines.

These are planned features, not part of the current training page.

## Live site

https://deciguesser.vercel.app/
