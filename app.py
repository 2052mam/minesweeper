from flask import Flask, render_template, jsonify, request, session
import random
import string
import time

app = Flask(__name__)
app.secret_key = 'minesweeper_secret_key_2024'

# In-memory game storage
games = {}

class MinesweeperGame:
    def __init__(self, rows=10, cols=10, mines=15):
        self.rows = rows
        self.cols = cols
        self.mine_count = mines
        self.board = [[0 for _ in range(cols)] for _ in range(rows)]
        self.revealed = [[False for _ in range(cols)] for _ in range(rows)]
        self.flagged = [[False for _ in range(cols)] for _ in range(rows)]
        self.mines = set()
        self.game_over = False
        self.won = False
        self.first_click = True
        self.start_time = None
        self.end_time = None
        self.flags_placed = 0

    def place_mines(self, exclude_row, exclude_col):
        """Place mines avoiding the first clicked cell and its neighbors"""
        exclude_zone = set()
        for dr in range(-1, 2):
            for dc in range(-1, 2):
                r, c = exclude_row + dr, exclude_col + dc
                if 0 <= r < self.rows and 0 <= c < self.cols:
                    exclude_zone.add((r, c))

        available_cells = [
            (r, c) for r in range(self.rows) for c in range(self.cols)
            if (r, c) not in exclude_zone
        ]

        mine_positions = random.sample(available_cells, min(self.mine_count, len(available_cells)))
        self.mines = set(mine_positions)

        for r, c in self.mines:
            self.board[r][c] = -1

        # Calculate numbers
        for r in range(self.rows):
            for c in range(self.cols):
                if self.board[r][c] != -1:
                    count = 0
                    for dr in range(-1, 2):
                        for dc in range(-1, 2):
                            nr, nc = r + dr, c + dc
                            if 0 <= nr < self.rows and 0 <= nc < self.cols:
                                if self.board[nr][nc] == -1:
                                    count += 1
                    self.board[r][c] = count

    def reveal(self, row, col):
        if self.game_over or self.flagged[row][col] or self.revealed[row][col]:
            return {'status': 'invalid'}

        if self.first_click:
            self.place_mines(row, col)
            self.first_click = False
            self.start_time = time.time()

        if self.board[row][col] == -1:
            self.revealed[row][col] = True
            self.game_over = True
            self.won = False
            self.end_time = time.time()
            # Reveal all mines
            for r, c in self.mines:
                self.revealed[r][c] = True
            return {'status': 'mine_hit'}

        self._flood_reveal(row, col)
        self._check_win()

        return {'status': 'revealed'}

    def _flood_reveal(self, row, col):
        if not (0 <= row < self.rows and 0 <= col < self.cols):
            return
        if self.revealed[row][col] or self.flagged[row][col]:
            return

        self.revealed[row][col] = True

        if self.board[row][col] == 0:
            for dr in range(-1, 2):
                for dc in range(-1, 2):
                    if dr == 0 and dc == 0:
                        continue
                    self._flood_reveal(row + dr, col + dc)

    def chord(self, row, col):
        """Reveal neighbors if flag count matches number"""
        if not self.revealed[row][col] or self.board[row][col] <= 0:
            return {'status': 'invalid'}

        flag_count = 0
        neighbors = []
        for dr in range(-1, 2):
            for dc in range(-1, 2):
                if dr == 0 and dc == 0:
                    continue
                nr, nc = row + dr, col + dc
                if 0 <= nr < self.rows and 0 <= nc < self.cols:
                    neighbors.append((nr, nc))
                    if self.flagged[nr][nc]:
                        flag_count += 1

        if flag_count == self.board[row][col]:
            for nr, nc in neighbors:
                if not self.flagged[nr][nc] and not self.revealed[nr][nc]:
                    if self.board[nr][nc] == -1:
                        self.revealed[nr][nc] = True
                        self.game_over = True
                        self.won = False
                        self.end_time = time.time()
                        for r, c in self.mines:
                            self.revealed[r][c] = True
                        return {'status': 'mine_hit'}
                    else:
                        self._flood_reveal(nr, nc)

        self._check_win()
        return {'status': 'chorded'}

    def toggle_flag(self, row, col):
        if self.game_over or self.revealed[row][col]:
            return {'status': 'invalid'}

        self.flagged[row][col] = not self.flagged[row][col]
        self.flags_placed += 1 if self.flagged[row][col] else -1

        return {'status': 'flagged', 'flagged': self.flagged[row][col]}

    def _check_win(self):
        total_cells = self.rows * self.cols
        revealed_count = sum(sum(row) for row in self.revealed)

        if revealed_count == total_cells - self.mine_count:
            self.won = True
            self.game_over = True
            self.end_time = time.time()
            # Auto-flag remaining mines
            for r, c in self.mines:
                self.flagged[r][c] = True

    def get_state(self):
        board_state = []
        for r in range(self.rows):
            row_state = []
            for c in range(self.cols):
                cell = {
                    'revealed': self.revealed[r][c],
                    'flagged': self.flagged[r][c],
                    'value': None
                }
                if self.revealed[r][c]:
                    cell['value'] = self.board[r][c]
                row_state.append(cell)
            board_state.append(row_state)

        elapsed = 0
        if self.start_time:
            end = self.end_time if self.end_time else time.time()
            elapsed = int(end - self.start_time)

        return {
            'board': board_state,
            'game_over': self.game_over,
            'won': self.won,
            'mine_count': self.mine_count,
            'flags_placed': self.flags_placed,
            'elapsed_time': elapsed,
            'rows': self.rows,
            'cols': self.cols
        }


def get_game_id():
    if 'game_id' not in session:
        session['game_id'] = ''.join(random.choices(string.ascii_letters + string.digits, k=16))
    return session['game_id']


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/new_game', methods=['POST'])
def new_game():
    data = request.get_json()
    difficulty = data.get('difficulty', 'medium')

    difficulties = {
        'easy': (9, 9, 10),
        'medium': (16, 16, 40),
        'hard': (16, 30, 99)
    }

    rows, cols, mines = difficulties.get(difficulty, difficulties['medium'])

    game_id = get_game_id()
    games[game_id] = MinesweeperGame(rows, cols, mines)

    return jsonify(games[game_id].get_state())


@app.route('/api/reveal', methods=['POST'])
def reveal():
    game_id = get_game_id()
    if game_id not in games:
        return jsonify({'error': 'No active game'}), 400

    data = request.get_json()
    row, col = data['row'], data['col']

    game = games[game_id]
    result = game.reveal(row, col)
    state = game.get_state()
    state['action_result'] = result

    return jsonify(state)


@app.route('/api/flag', methods=['POST'])
def flag():
    game_id = get_game_id()
    if game_id not in games:
        return jsonify({'error': 'No active game'}), 400

    data = request.get_json()
    row, col = data['row'], data['col']

    game = games[game_id]
    result = game.toggle_flag(row, col)
    state = game.get_state()
    state['action_result'] = result

    return jsonify(state)


@app.route('/api/chord', methods=['POST'])
def chord():
    game_id = get_game_id()
    if game_id not in games:
        return jsonify({'error': 'No active game'}), 400

    data = request.get_json()
    row, col = data['row'], data['col']

    game = games[game_id]
    result = game.chord(row, col)
    state = game.get_state()
    state['action_result'] = result

    return jsonify(state)


@app.route('/api/state', methods=['GET'])
def get_state():
    game_id = get_game_id()
    if game_id not in games:
        return jsonify({'error': 'No active game'}), 400

    return jsonify(games[game_id].get_state())


if __name__ == '__main__':
    app.run(debug=True, port=5000)