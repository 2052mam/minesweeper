// ============ GAME STATE ============
let currentDifficulty = 'easy';
let gameActive = false;
let pollInterval = null;
let boardData = null;
let isProcessing = false;

// Zoom / Pan state
let scale = 1, panX = 0, panY = 0;
const MIN_SCALE = 1, MAX_SCALE = 3.5;
let activePointers = new Map();
let lastPinchDist = null;
let isPanning = false;
let panStart = { x: 0, y: 0, panX: 0, panY: 0 };
let hintTimeout = null;

// ============ DOM ELEMENTS ============
const gameBoard = document.getElementById('gameBoard');
const boardViewport = document.getElementById('boardViewport');
const mineCountEl = document.getElementById('mineCount');
const timerEl = document.getElementById('timer');
const faceBtn = document.getElementById('faceBtn');
const faceEmoji = document.getElementById('faceEmoji');
const gameStatus = document.getElementById('gameStatus');
const loadingOverlay = document.getElementById('loadingOverlay');
const mobileHint = document.getElementById('mobileHint');

// ============ AUDIO ============
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

function playTone(freq, duration, type = 'sine', volume = 0.1) {
    try {
        if (!audioCtx) audioCtx = new AudioCtx();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.frequency.value = freq;
        osc.type = type;
        gain.gain.setValueAtTime(volume, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
    } catch (e) {}
}

function playClickSound() { playTone(400, 0.08, 'sine', 0.05); }
function playFlagSound() { playTone(600, 0.1, 'triangle', 0.06); }
function playExplosionSound() {
    playTone(80, 0.4, 'sawtooth', 0.15);
    setTimeout(() => playTone(60, 0.3, 'sawtooth', 0.1), 100);
}
function playWinSound() {
    [523, 659, 784, 1047].forEach((freq, i) => {
        setTimeout(() => playTone(freq, 0.3, 'sine', 0.08), i * 120);
    });
}

// ============ API ============
async function apiCall(endpoint, data = {}) {
    try {
        const response = await fetch(`/api/${endpoint}`, {
            method: endpoint === 'state' ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: endpoint === 'state' ? undefined : JSON.stringify(data)
        });
        return await response.json();
    } catch (error) {
        console.error('API Error:', error);
        return null;
    }
}

// ============ RESPONSIVE BOARD SIZING ============
function computeCellSize(rows, cols) {
    const vw = boardViewport.clientWidth - 6;
    const vh = boardViewport.clientHeight - 6;
    const gap = window.innerWidth <= 600 ? 2 : (window.innerWidth <= 1024 ? 3 : 4);

    let size = Math.floor(Math.min(
        (vw - (cols - 1) * gap) / cols,
        (vh - (rows - 1) * gap) / rows
    ));

    size = Math.max(10, Math.min(44, size));
    return { size, gap };
}

function applyBoardSizing(rows, cols) {
    const { size, gap } = computeCellSize(rows, cols);
    gameBoard.style.setProperty('--cell-size', `${size}px`);
    gameBoard.style.gap = `${gap}px`;
    gameBoard.style.gridTemplateColumns = `repeat(${cols}, ${size}px)`;
    gameBoard.style.width = `${cols * size + (cols - 1) * gap}px`;
    gameBoard.style.height = `${rows * size + (rows - 1) * gap}px`;
}

function resetZoomPan(animate = true) {
    scale = 1;
    panX = 0;
    panY = 0;
    applyTransform(animate);
}

function clampPan() {
    const boardW = gameBoard.offsetWidth;
    const boardH = gameBoard.offsetHeight;
    const vw = boardViewport.clientWidth;
    const vh = boardViewport.clientHeight;

    const scaledW = boardW * scale;
    const scaledH = boardH * scale;

    const maxX = Math.max(0, (scaledW - vw) / 2);
    const maxY = Math.max(0, (scaledH - vh) / 2);

    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
}

function applyTransform(animate = false) {
    gameBoard.classList.toggle('animated-transform', animate);
    gameBoard.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    if (animate) {
        setTimeout(() => gameBoard.classList.remove('animated-transform'), 260);
    }
}

// ============ ZOOM / PAN INTERACTIONS ============
function initZoomPan() {
    boardViewport.addEventListener('pointerdown', onViewportPointerDown);
    boardViewport.addEventListener('pointermove', onViewportPointerMove, { passive: false });
    window.addEventListener('pointerup', onViewportPointerUp);
    window.addEventListener('pointercancel', onViewportPointerUp);

    boardViewport.addEventListener('wheel', onWheelZoom, { passive: false });

    document.getElementById('zoomInBtn').addEventListener('click', () => {
        scale = Math.min(MAX_SCALE, scale + 0.4);
        clampPan();
        applyTransform(true);
    });
    document.getElementById('zoomOutBtn').addEventListener('click', () => {
        scale = Math.max(MIN_SCALE, scale - 0.4);
        clampPan();
        applyTransform(true);
    });
    document.getElementById('zoomResetBtn').addEventListener('click', () => resetZoomPan(true));
}

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function onViewportPointerDown(e) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        lastPinchDist = dist(pts[0], pts[1]);
        isPanning = false;
    } else if (activePointers.size === 1 && scale > 1.02) {
        isPanning = true;
        panStart = { x: e.clientX, y: e.clientY, panX, panY };
    }
}

function onViewportPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
        e.preventDefault();
        const pts = [...activePointers.values()];
        const newDist = dist(pts[0], pts[1]);
        if (lastPinchDist) {
            const delta = newDist / lastPinchDist;
            scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * delta));
            clampPan();
            applyTransform(false);
        }
        lastPinchDist = newDist;
    } else if (isPanning && activePointers.size === 1) {
        e.preventDefault();
        panX = panStart.panX + (e.clientX - panStart.x);
        panY = panStart.panY + (e.clientY - panStart.y);
        clampPan();
        applyTransform(false);
    }
}

function onViewportPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = null;
    if (activePointers.size === 0) isPanning = false;
}

function onWheelZoom(e) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.2 : 0.2;
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale + delta));
    clampPan();
    applyTransform(false);
}

// ============ GAME INIT ============
async function startNewGame(difficulty) {
    showLoading(true);
    currentDifficulty = difficulty;
    stopPolling();

    const state = await apiCall('new_game', { difficulty });
    showLoading(false);

    if (state) {
        boardData = state;
        gameActive = true;
        renderBoard(state);
        updateStats(state);
        resetFace();
        updateStatus('Click any cell to start!', 'ready');
        startPolling();
        maybeShowMobileHint(state.rows, state.cols);
    }
}

function maybeShowMobileHint(rows, cols) {
    clearTimeout(hintTimeout);
    const isSmall = window.innerWidth <= 700;
    const isDense = cols >= 16;

    if (isSmall && isDense) {
        mobileHint.classList.add('show');
        hintTimeout = setTimeout(() => mobileHint.classList.remove('show'), 4500);
    } else {
        mobileHint.classList.remove('show');
    }
}

// ============ BOARD RENDERING ============
function renderBoard(state) {
    const { rows, cols } = state;
    gameBoard.innerHTML = '';
    resetZoomPan(false);

    const fragment = document.createDocumentFragment();
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const cell = document.createElement('div');
            cell.classList.add('cell');
            cell.dataset.row = r;
            cell.dataset.col = c;

            cell.addEventListener('click', (e) => handleCellClick(e, r, c));
            cell.addEventListener('contextmenu', (e) => handleCellRightClick(e, r, c));
            cell.addEventListener('dblclick', (e) => handleCellDoubleClick(e, r, c));
            attachLongPress(cell, r, c);

            fragment.appendChild(cell);
        }
    }
    gameBoard.appendChild(fragment);

    requestAnimationFrame(() => {
        applyBoardSizing(rows, cols);
        updateBoardDisplay(state);
    });
}

function updateBoardDisplay(state) {
    const { board, game_over, won } = state;

    for (let r = 0; r < board.length; r++) {
        for (let c = 0; c < board[r].length; c++) {
            const cellData = board[r][c];
            const cellEl = gameBoard.querySelector(`[data-row="${r}"][data-col="${c}"]`);
            if (!cellEl) continue;

            cellEl.classList.remove('revealed', 'flagged', 'flag-icon', 'mine', 'mine-icon', 'mine-triggered');
            delete cellEl.dataset.value;
            cellEl.textContent = '';

            if (cellData.flagged) {
                cellEl.classList.add('flagged', 'flag-icon');
            } else if (cellData.revealed) {
                cellEl.classList.add('revealed');
                if (cellData.value === -1) {
                    cellEl.classList.add('mine', 'mine-icon');
                } else if (cellData.value > 0) {
                    cellEl.dataset.value = cellData.value;
                    cellEl.textContent = cellData.value;
                }
            }
        }
    }
}

// ============ LONG PRESS TO FLAG (TOUCH) ============
function attachLongPress(cell, row, col) {
    let pressTimer = null;
    let startX = 0, startY = 0;

    cell.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        if (!gameActive || isProcessing) return;
        if (cell.classList.contains('revealed') || (boardData && boardData.game_over)) return;

        startX = e.clientX;
        startY = e.clientY;

        pressTimer = setTimeout(async () => {
            pressTimer = null;
            cell.dataset.suppressClick = 'true';
            cell.classList.add('long-press-active');
            if (navigator.vibrate) navigator.vibrate(35);

            playFlagSound();
            isProcessing = true;
            const state = await apiCall('flag', { row, col });
            isProcessing = false;
            cell.classList.remove('long-press-active');

            if (state) {
                boardData = state;
                updateBoardDisplay(state);
                updateStats(state);
            }
        }, 450);
    });

    const cancelPress = (e) => {
        if (pressTimer && e && e.type === 'pointermove') {
            if (Math.abs(e.clientX - startX) < 10 && Math.abs(e.clientY - startY) < 10) return;
        }
        if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    };

    cell.addEventListener('pointermove', cancelPress);
    cell.addEventListener('pointerup', cancelPress);
    cell.addEventListener('pointerleave', cancelPress);
}

// ============ CELL INTERACTIONS ============
async function handleCellClick(e, row, col) {
    const cellEl = e.currentTarget;

    if (cellEl.dataset.suppressClick === 'true') {
        delete cellEl.dataset.suppressClick;
        return;
    }

    if (!gameActive || isProcessing) return;
    if (boardData.game_over) return;
    if (cellEl.classList.contains('flagged') || cellEl.classList.contains('revealed')) return;

    createRipple(e, cellEl);
    isProcessing = true;
    setFaceState('surprised');

    const state = await apiCall('reveal', { row, col });
    isProcessing = false;

    if (state) {
        boardData = state;
        updateBoardDisplay(state);
        updateStats(state);

        if (state.action_result.status === 'mine_hit') {
            handleMineHit(row, col);
        } else if (state.won) {
            handleWin(state);
        } else {
            resetFace();
        }
    }
}

async function handleCellRightClick(e, row, col) {
    e.preventDefault();
    if (!gameActive || isProcessing) return;
    if (boardData.game_over) return;

    const cellEl = e.currentTarget;
    if (cellEl.classList.contains('revealed')) return;

    playFlagSound();
    isProcessing = true;

    const state = await apiCall('flag', { row, col });
    isProcessing = false;

    if (state) {
        boardData = state;
        updateBoardDisplay(state);
        updateStats(state);
    }
}

async function handleCellDoubleClick(e, row, col) {
    if (!gameActive || isProcessing) return;
    if (boardData.game_over) return;

    const cellEl = e.currentTarget;
    if (!cellEl.classList.contains('revealed')) return;

    isProcessing = true;
    const state = await apiCall('chord', { row, col });
    isProcessing = false;

    if (state) {
        boardData = state;
        updateBoardDisplay(state);
        updateStats(state);

        if (state.action_result.status === 'mine_hit') {
            handleMineHit(row, col);
        } else if (state.won) {
            handleWin(state);
        }
    }
}

// ============ VISUAL EFFECTS ============
function createRipple(e, element) {
    const ripple = document.createElement('span');
    ripple.classList.add('ripple');
    const rect = element.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const clientX = e.clientX ?? rect.left + rect.width / 2;
    const clientY = e.clientY ?? rect.top + rect.height / 2;
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${clientX - rect.left - size / 2}px`;
    ripple.style.top = `${clientY - rect.top - size / 2}px`;
    element.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
    playClickSound();
}

function handleMineHit(triggerRow, triggerCol) {
    gameActive = false;
    stopPolling();
    playExplosionSound();
    setFaceState('dead');

    const triggerCell = gameBoard.querySelector(`[data-row="${triggerRow}"][data-col="${triggerCol}"]`);
    if (triggerCell) triggerCell.classList.add('mine-triggered');

    const mineCells = gameBoard.querySelectorAll('.mine');
    mineCells.forEach((cell, i) => { cell.style.animationDelay = `${i * 0.05}s`; });

    updateStatus('Game Over - Mine hit!', 'danger');
    setTimeout(() => showModal('loseModal'), 600);
}

function handleWin(state) {
    gameActive = false;
    stopPolling();
    playWinSound();
    setFaceState('cool');
    updateStatus('Victory! All mines cleared!', 'success');

    setTimeout(() => {
        document.getElementById('winTime').textContent = state.elapsed_time;
        showModal('winModal');
        launchConfetti();
    }, 400);
}

function launchConfetti() {
    const container = document.getElementById('confettiContainer');
    container.innerHTML = '';
    const colors = ['#6c5ce7', '#00d2d3', '#feca57', '#ff6b6b', '#2ed573', '#a29bfe'];

    for (let i = 0; i < 50; i++) {
        const piece = document.createElement('div');
        piece.classList.add('confetti-piece');
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.background = colors[Math.floor(Math.random() * colors.length)];
        piece.style.animationDuration = `${1 + Math.random() * 2}s`;
        piece.style.animationDelay = `${Math.random() * 0.5}s`;
        piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
        container.appendChild(piece);
    }
}

// ============ UI UPDATES ============
function updateStats(state) {
    const remainingMines = state.mine_count - state.flags_placed;
    mineCountEl.textContent = String(Math.max(0, remainingMines)).padStart(2, '0');
    timerEl.textContent = String(state.elapsed_time).padStart(3, '0');
}

function updateStatus(text, type = 'active') {
    gameStatus.textContent = text;
    const dot = document.querySelector('.pulse-dot');
    const colors = { ready: '#feca57', active: '#2ed573', danger: '#ff4757', success: '#2ed573' };
    dot.style.background = colors[type] || colors.active;
    dot.style.boxShadow = `0 0 10px ${colors[type] || colors.active}`;
}

function setFaceState(state) {
    const faces = { normal: '🙂', surprised: '😮', dead: '😵', cool: '😎', worried: '😬' };
    faceEmoji.textContent = faces[state] || faces.normal;
}

function resetFace() { setFaceState('normal'); }

function showModal(id) { document.getElementById(id).classList.add('active'); }
function closeModal(id) {
    document.getElementById(id).classList.remove('active');
    startNewGame(currentDifficulty);
}

function showLoading(show) { loadingOverlay.classList.toggle('active', show); }

// ============ AJAX POLLING ============
function startPolling() {
    stopPolling();
    pollInterval = setInterval(async () => {
        if (!gameActive) return;
        const state = await apiCall('state');
        if (state && !state.error) {
            boardData = state;
            timerEl.textContent = String(state.elapsed_time).padStart(3, '0');
            updateBoardDisplay(state);
            updateStats(state);
        }
    }, 1000);
}

function stopPolling() {
    if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
}

// ============ RESIZE / ORIENTATION HANDLING ============
let resizeTimer = null;
function handleViewportResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (boardData) {
            applyBoardSizing(boardData.rows, boardData.cols);
            resetZoomPan(false);
        }
    }, 150);
}

window.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', handleViewportResize);

// ============ EVENT LISTENERS ============
document.querySelectorAll('.diff-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        startNewGame(btn.dataset.diff);
    });
});

faceBtn.addEventListener('click', () => startNewGame(currentDifficulty));

gameBoard.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('mousedown', (e) => {
    if (e.target.closest('.cell') && !e.target.closest('.revealed')) setFaceState('worried');
});
document.addEventListener('mouseup', () => {
    if (gameActive && !boardData?.game_over) resetFace();
});

// ============ INITIALIZE ============
window.addEventListener('DOMContentLoaded', () => {
    initZoomPan();
    startNewGame('easy');
});