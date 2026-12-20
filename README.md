# Deciguesser

Deciguesser is a small browser-based experiment in online learning. It observes a sequence of digits from **0 to 9**, tries to predict the next digit, and updates its model as each new digit is entered.

**Live demo:** https://deciguesser.vercel.app/

## How the current version works

The current version is a sequence-learning demo:

1. Enter a digit from `0` to `9`.
2. The model uses the most recently entered digit to estimate which digit is likely to come next.
3. When you enter the next digit, the app checks whether its previous prediction was correct.
4. The model updates its weights using that result, then continues learning from the sequence.

The model is a simple **online softmax-regression classifier** with 10 possible output classes (digits `0`–`9`). It uses a 10 × 10 weight table to learn the relationship between the previous digit and the next digit, plus one bias value for each possible next digit.

The page currently displays its prediction and whether that prediction matched the next digit. This makes the current version useful for experimenting with sequential learning, but it is **not a fully blind test**: seeing the prediction could influence the digit a person chooses next.

## Training mode and blind challenge mode

These are two different ways to evaluate the idea:

- **Sequence-learning mode (current):** A person enters digits one after another. Each new digit provides the answer used to score and update the previous prediction.
- **Blind challenge mode (planned):** The model makes a prediction and shows it only to a middleman. The middleman asks the participant to choose a digit without revealing the model's guess. The middleman records the participant's answer, compares it with the hidden prediction, and then uses the result as another learning signal.

Blind challenge mode is a planned feature; it is **not implemented in the current version**. Keeping the prediction hidden from the participant is important because the goal is to test the model against the participant's uninfluenced choice, rather than a choice affected by seeing the guess.

## Data and privacy

The current app saves its model state and entered sequence in the browser's `localStorage`, so the data remains available after a page reload in the same browser. The current client-side app does not send that saved state to a server. Use the **Reset** control to erase the saved sequence, model weights, and prediction statistics in that browser.

## Run locally

No build step is required for the current version.

1. Clone or download this repository.
2. Open `index.html` in a modern web browser.

The project can also be deployed as a static website, for example with Vercel.

## Project files

- `index.html` — page structure and input controls.
- `style.css` — page styling.
- `script.js` — prediction model, online updates, browser storage, and interaction logic.

## Limitations

Deciguesser is an experimental learning demo, not a guarantee that a person's choices can be predicted. The current model conditions its next-digit prediction on the immediately preceding digit; it does not yet use a richer history of the sequence or implement the planned intermediary-based blind challenge.
