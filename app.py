"""
Sudoku Game - Flask Backend
----------------------------
Generates puzzles, validates moves, gives hints, and solves boards.
Solutions are kept server-side (in memory) so the client can never
peek at the answer key by reading page source.
"""

import copy
import random
import uuid

from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

# In-memory game store: { game_id: {"solution": [[..]], "puzzle": [[..]]} }
GAMES = {}

DIFFICULTY_CLUES = {
    "easy": 42,
    "medium": 34,
    "hard": 28,
    "expert": 22,
}


# --------------------------------------------------------------------------
# Core Sudoku engine
# --------------------------------------------------------------------------
def make_empty_board():
    return [[0] * 9 for _ in range(9)]


def is_valid(board, row, col, num):
    if any(board[row][c] == num for c in range(9)):
        return False
    if any(board[r][col] == num for r in range(9)):
        return False
    box_r, box_c = 3 * (row // 3), 3 * (col // 3)
    for r in range(box_r, box_r + 3):
        for c in range(box_c, box_c + 3):
            if board[r][c] == num:
                return False
    return True


def find_empty(board):
    for r in range(9):
        for c in range(9):
            if board[r][c] == 0:
                return r, c
    return None


def solve_board(board, randomized=False):
    """Backtracking solver. Fills `board` in place. Returns True if solved."""
    empty = find_empty(board)
    if not empty:
        return True
    row, col = empty
    nums = list(range(1, 10))
    if randomized:
        random.shuffle(nums)
    for num in nums:
        if is_valid(board, row, col, num):
            board[row][col] = num
            if solve_board(board, randomized):
                return True
            board[row][col] = 0
    return False


def count_solutions(board, limit=2):
    """Counts solutions up to `limit` (used to guarantee a unique puzzle)."""
    empty = find_empty(board)
    if not empty:
        return 1
    row, col = empty
    total = 0
    for num in range(1, 10):
        if is_valid(board, row, col, num):
            board[row][col] = num
            total += count_solutions(board, limit - total)
            board[row][col] = 0
            if total >= limit:
                break
    return total


def generate_full_board():
    board = make_empty_board()
    solve_board(board, randomized=True)
    return board


def generate_puzzle(clues=34):
    """Removes cells from a full solution while keeping a unique solution."""
    solution = generate_full_board()
    puzzle = copy.deepcopy(solution)

    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)

    cells_to_remove = 81 - clues
    removed = 0

    for (r, c) in cells:
        if removed >= cells_to_remove:
            break
        backup = puzzle[r][c]
        puzzle[r][c] = 0

        test_board = copy.deepcopy(puzzle)
        if count_solutions(test_board, limit=2) != 1:
            puzzle[r][c] = backup  # restore, removing broke uniqueness
        else:
            removed += 1

    return puzzle, solution


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/new-game", methods=["POST"])
def new_game():
    data = request.get_json(silent=True) or {}
    difficulty = data.get("difficulty", "medium")
    clues = DIFFICULTY_CLUES.get(difficulty, 34)

    puzzle, solution = generate_puzzle(clues)
    game_id = str(uuid.uuid4())
    GAMES[game_id] = {"solution": solution, "puzzle": puzzle}

    givens = [[cell != 0 for cell in row] for row in puzzle]

    return jsonify({
        "game_id": game_id,
        "puzzle": puzzle,
        "givens": givens,
        "difficulty": difficulty,
    })


@app.route("/api/check-board", methods=["POST"])
def check_board():
    data = request.get_json(silent=True) or {}
    game_id = data.get("game_id")
    board = data.get("board")

    game = GAMES.get(game_id)
    if not game:
        return jsonify({"error": "Game not found"}), 404

    solution = game["solution"]
    errors = []
    complete = True

    for r in range(9):
        for c in range(9):
            val = board[r][c]
            if val == 0:
                complete = False
            elif val != solution[r][c]:
                errors.append({"row": r, "col": c})

    solved = complete and not errors
    return jsonify({"errors": errors, "solved": solved})


@app.route("/api/hint", methods=["POST"])
def hint():
    data = request.get_json(silent=True) or {}
    game_id = data.get("game_id")
    board = data.get("board")

    game = GAMES.get(game_id)
    if not game:
        return jsonify({"error": "Game not found"}), 404

    solution = game["solution"]
    empty_or_wrong = [
        (r, c) for r in range(9) for c in range(9)
        if board[r][c] != solution[r][c]
    ]

    if not empty_or_wrong:
        return jsonify({"done": True})

    r, c = random.choice(empty_or_wrong)
    return jsonify({"row": r, "col": c, "value": solution[r][c], "done": False})


@app.route("/api/solve", methods=["POST"])
def solve():
    data = request.get_json(silent=True) or {}
    game_id = data.get("game_id")

    game = GAMES.get(game_id)
    if not game:
        return jsonify({"error": "Game not found"}), 404

    return jsonify({"solution": game["solution"]})


if __name__ == "__main__":
    app.run(debug=True, port=5000)