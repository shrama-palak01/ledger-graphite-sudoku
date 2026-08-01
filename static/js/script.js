/* ==========================================================================
   Ledger & Graphite — Sudoku front-end logic
   Talks to the Flask API for generation / validation / hints / solving.
   ========================================================================== */

const boardEl = document.getElementById("board");
const timerEl = document.getElementById("timer");
const mistakeEl = document.getElementById("mistake-count");
const toastEl = document.getElementById("toast");
const sealEl = document.getElementById("win-seal");
const difficultySelect = document.getElementById("difficulty");

const newGameBtn = document.getElementById("new-game-btn");
const undoBtn = document.getElementById("undo-btn");
const eraseBtn = document.getElementById("erase-btn");
const notesBtn = document.getElementById("notes-btn");
const hintBtn = document.getElementById("hint-btn");
const checkBtn = document.getElementById("check-btn");
const solveBtn = document.getElementById("solve-btn");
const numpad = document.getElementById("numpad");

let gameId = null;
let board = [];        // current values, 9x9
let givens = [];       // boolean 9x9, true = fixed clue
let notes = [];         // 9x9 array of Set<number>
let history = [];      // stack of {row, col, prevValue, prevNotes}
let selected = null;    // {row, col}
let notesMode = false;
let mistakes = 0;
const MAX_MISTAKES = 3;
let timerInterval = null;
let secondsElapsed = 0;
let gameOver = false;

// --------------------------------------------------------------------------
// Init
// --------------------------------------------------------------------------
buildBoardDom();
startNewGame();

newGameBtn.addEventListener("click", startNewGame);
undoBtn.addEventListener("click", undo);
eraseBtn.addEventListener("click", eraseSelected);
notesBtn.addEventListener("click", toggleNotesMode);
hintBtn.addEventListener("click", giveHint);
checkBtn.addEventListener("click", checkBoard);
solveBtn.addEventListener("click", revealSolution);

numpad.addEventListener("click", (e) => {
  const btn = e.target.closest(".num-btn");
  if (!btn) return;
  placeNumber(parseInt(btn.dataset.num, 10));
});

document.addEventListener("keydown", (e) => {
  if (!selected) return;
  if (e.key >= "1" && e.key <= "9") {
    placeNumber(parseInt(e.key, 10));
  } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
    eraseSelected();
  } else if (e.key.startsWith("Arrow")) {
    moveSelection(e.key);
    e.preventDefault();
  }
});

// --------------------------------------------------------------------------
// Board DOM construction
// --------------------------------------------------------------------------
function buildBoardDom() {
  boardEl.innerHTML = "";
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const cell = document.createElement("div");
      cell.className = "cell";
      cell.dataset.row = r;
      cell.dataset.col = c;
      cell.tabIndex = 0;
      cell.addEventListener("click", () => selectCell(r, c));
      boardEl.appendChild(cell);
    }
  }
}

function cellEl(r, c) {
  return boardEl.querySelector(`.cell[data-row="${r}"][data-col="${c}"]`);
}

// --------------------------------------------------------------------------
// Game lifecycle
// --------------------------------------------------------------------------
async function startNewGame() {
  setLoading(true);
  try {
    const res = await fetch("/api/new-game", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ difficulty: difficultySelect.value }),
    });
    const data = await res.json();

    gameId = data.game_id;
    board = data.puzzle.map((row) => row.slice());
    givens = data.givens;
    notes = Array.from({ length: 9 }, () =>
      Array.from({ length: 9 }, () => new Set())
    );
    history = [];
    selected = null;
    mistakes = 0;
    gameOver = false;
    notesMode = false;
    notesBtn.textContent = "Notes: Off";
    notesBtn.classList.remove("active");

    updateMistakeDisplay();
    renderBoard();
    resetTimer();
    hideSeal();
    showToast(`New ${data.difficulty} puzzle — good luck.`);
  } catch (err) {
    showToast("Could not reach the server. Is Flask running?");
    console.error(err);
  } finally {
    setLoading(false);
  }
}

function setLoading(isLoading) {
  newGameBtn.disabled = isLoading;
}

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------
function renderBoard() {
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      renderCell(r, c);
    }
  }
  updateNumpadState();
}

function renderCell(r, c) {
  const el = cellEl(r, c);
  const val = board[r][c];
  el.classList.toggle("given", !!givens[r][c]);
  el.classList.remove("error");

  if (val !== 0) {
    el.textContent = val;
  } else if (notes[r][c].size > 0) {
    el.textContent = "";
    const grid = document.createElement("div");
    grid.className = "notes-grid";
    for (let n = 1; n <= 9; n++) {
      const span = document.createElement("span");
      span.textContent = notes[r][c].has(n) ? n : "";
      grid.appendChild(span);
    }
    el.appendChild(grid);
  } else {
    el.textContent = "";
  }
}

function highlightSelection() {
  document.querySelectorAll(".cell").forEach((el) => {
    el.classList.remove("selected", "peer", "same-value");
  });
  if (!selected) return;

  const { row, col } = selected;
  const val = board[row][col];

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const sameRow = r === row;
      const sameCol = c === col;
      const sameBox =
        Math.floor(r / 3) === Math.floor(row / 3) &&
        Math.floor(c / 3) === Math.floor(col / 3);
      if (sameRow || sameCol || sameBox) {
        cellEl(r, c).classList.add("peer");
      }
      if (val !== 0 && board[r][c] === val) {
        cellEl(r, c).classList.add("same-value");
      }
    }
  }
  cellEl(row, col).classList.add("selected");
}

function updateNumpadState() {
  const counts = Array(10).fill(0);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (board[r][c] !== 0) counts[board[r][c]]++;
    }
  }
  numpad.querySelectorAll(".num-btn").forEach((btn) => {
    const n = parseInt(btn.dataset.num, 10);
    btn.classList.toggle("exhausted", counts[n] >= 9);
  });
}

// --------------------------------------------------------------------------
// Selection & input
// --------------------------------------------------------------------------
function selectCell(r, c) {
  if (gameOver) return;
  selected = { row: r, col: c };
  highlightSelection();
}

function moveSelection(key) {
  if (!selected) {
    selected = { row: 0, col: 0 };
  }
  let { row, col } = selected;
  if (key === "ArrowUp") row = Math.max(0, row - 1);
  if (key === "ArrowDown") row = Math.min(8, row + 1);
  if (key === "ArrowLeft") col = Math.max(0, col - 1);
  if (key === "ArrowRight") col = Math.min(8, col + 1);
  selected = { row, col };
  highlightSelection();
}

function placeNumber(num) {
  if (!selected || gameOver) return;
  const { row, col } = selected;
  if (givens[row][col]) return;

  history.push({
    row,
    col,
    prevValue: board[row][col],
    prevNotes: new Set(notes[row][col]),
  });

  if (notesMode) {
    if (board[row][col] !== 0) return; // can't pencil into a filled cell
    if (notes[row][col].has(num)) {
      notes[row][col].delete(num);
    } else {
      notes[row][col].add(num);
    }
  } else {
    board[row][col] = num;
    notes[row][col].clear();
  }

  renderCell(row, col);
  highlightSelection();
  updateNumpadState();
}

function eraseSelected() {
  if (!selected || gameOver) return;
  const { row, col } = selected;
  if (givens[row][col]) return;

  history.push({
    row,
    col,
    prevValue: board[row][col],
    prevNotes: new Set(notes[row][col]),
  });

  board[row][col] = 0;
  notes[row][col].clear();
  renderCell(row, col);
  highlightSelection();
  updateNumpadState();
}

function undo() {
  if (history.length === 0 || gameOver) return;
  const last = history.pop();
  board[last.row][last.col] = last.prevValue;
  notes[last.row][last.col] = last.prevNotes;
  renderCell(last.row, last.col);
  highlightSelection();
  updateNumpadState();
}

function toggleNotesMode() {
  notesMode = !notesMode;
  notesBtn.textContent = notesMode ? "Notes: On" : "Notes: Off";
  notesBtn.classList.toggle("active", notesMode);
}

// --------------------------------------------------------------------------
// Server-backed actions
// --------------------------------------------------------------------------
async function checkBoard() {
  if (!gameId || gameOver) return;
  try {
    const res = await fetch("/api/check-board", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game_id: gameId, board }),
    });
    const data = await res.json();

    document.querySelectorAll(".cell.error").forEach((el) =>
      el.classList.remove("error")
    );

    if (data.errors.length > 0) {
      mistakes += 1;
      updateMistakeDisplay();
      data.errors.forEach(({ row, col }) => {
        cellEl(row, col).classList.add("error");
      });
      showToast(`${data.errors.length} cell(s) don't match — take another look.`);

      if (mistakes >= MAX_MISTAKES) {
        endGame(false);
      }
    } else if (data.solved) {
      endGame(true);
    } else {
      showToast("Looking good so far — no mistakes yet.");
    }
  } catch (err) {
    showToast("Couldn't check the board — connection issue.");
    console.error(err);
  }
}

async function giveHint() {
  if (!gameId || gameOver) return;
  try {
    const res = await fetch("/api/hint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game_id: gameId, board }),
    });
    const data = await res.json();

    if (data.done) {
      showToast("Nothing left to hint — the board is already correct.");
      return;
    }

    const { row, col, value } = data;
    history.push({
      row,
      col,
      prevValue: board[row][col],
      prevNotes: new Set(notes[row][col]),
    });

    board[row][col] = value;
    notes[row][col].clear();
    renderCell(row, col);
    cellEl(row, col).classList.add("hint-flash");
    setTimeout(() => cellEl(row, col).classList.remove("hint-flash"), 900);
    highlightSelection();
    updateNumpadState();
  } catch (err) {
    showToast("Couldn't fetch a hint — connection issue.");
    console.error(err);
  }
}

async function revealSolution() {
  if (!gameId || gameOver) return;
  if (!confirm("This reveals the full solution and ends the puzzle. Continue?")) {
    return;
  }
  try {
    const res = await fetch("/api/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game_id: gameId }),
    });
    const data = await res.json();
    board = data.solution.map((row) => row.slice());
    notes = Array.from({ length: 9 }, () =>
      Array.from({ length: 9 }, () => new Set())
    );
    renderBoard();
    endGame(null); // null = revealed, not a "win"
    showToast("Here's the solution — better luck fully on your own next time.");
  } catch (err) {
    showToast("Couldn't fetch the solution — connection issue.");
    console.error(err);
  }
}

// --------------------------------------------------------------------------
// Game end / timer / toast / seal helpers
// --------------------------------------------------------------------------
function endGame(won) {
  gameOver = true;
  stopTimer();
  if (won === true) {
    showSeal();
    showToast(`Solved in ${timerEl.textContent} with ${mistakes} mistake(s).`);
  } else if (won === false) {
    showToast("Three mistakes reached — the puzzle is locked. Start a new one!");
  }
}

function resetTimer() {
  stopTimer();
  secondsElapsed = 0;
  timerEl.textContent = "00:00";
  timerInterval = setInterval(() => {
    secondsElapsed += 1;
    const m = String(Math.floor(secondsElapsed / 60)).padStart(2, "0");
    const s = String(secondsElapsed % 60).padStart(2, "0");
    timerEl.textContent = `${m}:${s}`;
  }, 1000);
}

function stopTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
}

function updateMistakeDisplay() {
  mistakeEl.textContent = `${mistakes} / ${MAX_MISTAKES}`;
}

let toastTimeout = null;
function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toastEl.classList.remove("show"), 3200);
}

function showSeal() {
  sealEl.classList.add("show");
}
function hideSeal() {
  sealEl.classList.remove("show");
}