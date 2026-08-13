const DEFAULT_SIZE = 8
const BOARD_SIZES = [2, 4, 8, 16]
const GROUP_COLORS = [
    'hsl(190 78% 58%)',
    'hsl(152 58% 50%)',
    'hsl(268 62% 68%)',
    'hsl(338 72% 64%)',
    'hsl(48 80% 58%)',
]
const DIVIDER_STYLES = [
    { width: 3.5, color: 'hsl(42 88% 70%)' },
    { width: 2.15, color: 'hsl(16 82% 62%)' },
    { width: 1.15, color: 'hsl(330 62% 64%)' },
]
const DOUBLE_TAP_MS = 320

let gSize = DEFAULT_SIZE
let gShowPattern = false
let gGroupColors = true
let gDividerDepth = 0
let gGroups = []
let gNextGroupId = 1
let gBlocked = new Set()
let gPast = []
let gFuture = []
let gDraftCells = null
let gIsDrawing = false
let gLastDrawCell = null
let gPendingTapTimer = null
let gPendingTapCell = null

function onInit() {
    renderApp()
    bindBoardPointer()
    window.addEventListener('keydown', onHistoryKeydown)
}

function onSizeChange(size) {
    if (!BOARD_SIZES.includes(size) || size === gSize) return

    commitAction(() => {
        gSize = size
        gDividerDepth = Math.min(gDividerDepth, getMaxDividerDepth())
        pruneGroups()
        pruneBlocked()
    })
}

function onClearGroups() {
    if (!gGroups.length && gBlocked.size === 0) return

    commitAction(() => {
        gGroups = []
        gBlocked = new Set()
    })
}

function onTogglePattern() {
    gShowPattern = !gShowPattern
    updatePatternToggle()
}

function onToggleGroupColors() {
    gGroupColors = !gGroupColors
    updateGroupColorToggle()
    applyGroupStyles()
}

function onDividerStep(delta) {
    commitAction(() => {
        const next = gDividerDepth + delta
        const max = getMaxDividerDepth()
        if (next < 0 || next > max) return
        gDividerDepth = next
    })
}

function onUndo() {
    if (gIsDrawing || !gPast.length) return

    cancelPendingTap()
    gFuture.push(getState())
    setState(gPast.pop())
    renderApp()
}

function onRedo() {
    if (gIsDrawing || !gFuture.length) return

    cancelPendingTap()
    gPast.push(getState())
    setState(gFuture.pop())
    renderApp()
}

function commitAction(mutate) {
    cancelPendingTap()
    const before = getState()
    mutate()
    const after = getState()

    if (statesEqual(before, after)) return

    gPast.push(before)
    gFuture = []
    renderApp()
}

function getState() {
    return {
        size: gSize,
        dividerDepth: gDividerDepth,
        groups: cloneGroups(gGroups),
        nextGroupId: gNextGroupId,
        blocked: [...gBlocked].sort(),
    }
}

function setState(state) {
    gSize = state.size
    gDividerDepth = Math.min(state.dividerDepth, getMaxDividerDepth())
    gGroups = cloneGroups(state.groups || [])
    gNextGroupId = state.nextGroupId || 1
    gBlocked = new Set(state.blocked || [])
    pruneGroups()
    pruneBlocked()
}

function cloneGroups(groups) {
    return groups.map((group) => ({
        id: group.id,
        cells: group.cells.map((cell) => ({ row: cell.row, col: cell.col })),
    }))
}

function statesEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b)
}

function onHistoryKeydown(event) {
    const key = event.key.toLowerCase()
    const hasModifier = event.metaKey || event.ctrlKey
    if (!hasModifier) return

    if (key === 'z' && event.shiftKey) {
        event.preventDefault()
        onRedo()
        return
    }

    if (key === 'z') {
        event.preventDefault()
        onUndo()
        return
    }

    if (key === 'y') {
        event.preventDefault()
        onRedo()
    }
}

function bindBoardPointer() {
    const frame = document.querySelector('.board-frame')
    frame.addEventListener('pointerdown', onBoardPointerDown)
    frame.addEventListener('pointermove', onBoardPointerMove)
    frame.addEventListener('pointerup', onBoardPointerUp)
    frame.addEventListener('pointercancel', onBoardPointerUp)
}

function onBoardPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return

    const cell = getCellFromPoint(event)
    if (!cell) return

    if (isPendingTapOn(cell)) {
        cancelPendingTap()
        event.preventDefault()
        toggleBlockedFromCell(cell)
        return
    }

    flushPendingTap()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    gIsDrawing = true
    gDraftCells = new Set()
    gLastDrawCell = cell
    addDraftCell(cell)
    applyGroupStyles()
}

function onBoardPointerMove(event) {
    if (!gIsDrawing) return

    const cell = getCellFromPoint(event)
    if (!cell) return

    forEachCellOnLine(gLastDrawCell, cell, addDraftCell)
    gLastDrawCell = cell
    applyGroupStyles()
}

function onBoardPointerUp() {
    if (!gIsDrawing) return

    const cells = [...gDraftCells].map(parseCellKey)
    gIsDrawing = false
    gDraftCells = null
    gLastDrawCell = null

    if (!cells.length) {
        applyGroupStyles()
        return
    }

    if (cells.length > 1) {
        commitAction(() => addGroup(cells))
        return
    }

    applyGroupStyles()
    gPendingTapCell = cells[0]
    gPendingTapTimer = setTimeout(() => {
        const tapCell = gPendingTapCell
        gPendingTapTimer = null
        gPendingTapCell = null
        if (tapCell) commitAction(() => addGroup([tapCell]))
    }, DOUBLE_TAP_MS)
}

function isPendingTapOn(cell) {
    return Boolean(
        gPendingTapTimer &&
        gPendingTapCell &&
        gPendingTapCell.row === cell.row &&
        gPendingTapCell.col === cell.col
    )
}

function cancelPendingTap() {
    if (!gPendingTapTimer) return
    clearTimeout(gPendingTapTimer)
    gPendingTapTimer = null
    gPendingTapCell = null
}

function flushPendingTap() {
    if (!gPendingTapTimer || !gPendingTapCell) return

    const cell = gPendingTapCell
    cancelPendingTap()
    commitAction(() => addGroup([cell]))
}

function toggleBlockedFromCell(cell) {
    const group = getGroupAt(cell)
    const targets = group ? group.cells : [cell]
    commitAction(() => toggleBlockedCells(targets))
}

function toggleBlockedCells(cells) {
    const keys = cells.map((cell) => cellKey(cell.row, cell.col))
    const allBlocked = keys.every((key) => gBlocked.has(key))

    keys.forEach((key) => {
        if (allBlocked) gBlocked.delete(key)
        else gBlocked.add(key)
    })
}

function getGroupAt(cell) {
    return gGroups.find((group) =>
        group.cells.some((item) => item.row === cell.row && item.col === cell.col)
    )
}

function addDraftCell(cell) {
    gDraftCells.add(cellKey(cell.row, cell.col))
}

function addGroup(cells) {
    const keys = new Set(cells.map((cell) => cellKey(cell.row, cell.col)))

    gGroups = gGroups
        .map((group) => ({
            id: group.id,
            cells: group.cells.filter((cell) => !keys.has(cellKey(cell.row, cell.col))),
        }))
        .filter((group) => group.cells.length > 0)

    gGroups.push({
        id: gNextGroupId++,
        cells: cells.map((cell) => ({ row: cell.row, col: cell.col })),
    })
}

function pruneGroups() {
    gGroups = gGroups
        .map((group) => ({
            id: group.id,
            cells: group.cells.filter((cell) => cell.row < gSize && cell.col < gSize),
        }))
        .filter((group) => group.cells.length > 0)
}

function pruneBlocked() {
    gBlocked = new Set(
        [...gBlocked].filter((key) => {
            const { row, col } = parseCellKey(key)
            return row < gSize && col < gSize
        })
    )
}

function getCellFromPoint(event) {
    const board = document.getElementById('board')
    const rect = board.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top

    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null

    const col = Math.min(gSize - 1, Math.floor((x / rect.width) * gSize))
    const row = Math.min(gSize - 1, Math.floor((y / rect.height) * gSize))
    return { row, col }
}

function forEachCellOnLine(from, to, fn) {
    const dx = to.col - from.col
    const dy = to.row - from.row
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1)

    for (let i = 0; i <= steps; i++) {
        fn({
            row: Math.round(from.row + (dy * i) / steps),
            col: Math.round(from.col + (dx * i) / steps),
        })
    }
}

function cellKey(row, col) {
    return `${row},${col}`
}

function parseCellKey(key) {
    const [row, col] = key.split(',').map(Number)
    return { row, col }
}

function renderApp() {
    renderBoard()
    updateSizeControls()
    updatePatternToggle()
    updateGroupColorToggle()
    updateDividerControl()
    updateHistoryButtons()
}

function renderBoard() {
    const board = document.getElementById('board')
    board.replaceChildren()
    board.style.setProperty('--size', String(gSize))
    board.classList.toggle('show-pattern', gShowPattern)
    board.classList.toggle('group-plain', !gGroupColors)

    const tbody = document.createElement('tbody')

    for (let row = 0; row < gSize; row++) {
        const tr = document.createElement('tr')

        for (let col = 0; col < gSize; col++) {
            const td = document.createElement('td')
            const isDark = (row + col) % 2 === 1
            td.className = isDark ? 'cell-dark' : 'cell-light'
            td.dataset.row = String(row)
            td.dataset.col = String(col)
            tr.appendChild(td)
        }

        tbody.appendChild(tr)
    }

    board.appendChild(tbody)
    renderDividers()
    applyGroupStyles()
}

function renderDividers() {
    const overlay = document.getElementById('dividers')
    overlay.replaceChildren()

    const depth = Math.min(gDividerDepth, getMaxDividerDepth())
    if (depth === 0) return

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 100 100')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.classList.add('dividers-svg')

    for (let k = depth; k >= 1; k--) {
        const parts = 2 ** k
        const style = getDividerStyle(k)

        for (let i = 1; i < parts; i++) {
            const pos = (i / parts) * 100
            svg.appendChild(createDividerLine(pos, 0, pos, 100, style))
            svg.appendChild(createDividerLine(0, pos, 100, pos, style))
        }
    }

    overlay.appendChild(svg)
}

function createDividerLine(x1, y1, x2, y2, style) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    line.setAttribute('x1', String(x1))
    line.setAttribute('y1', String(y1))
    line.setAttribute('x2', String(x2))
    line.setAttribute('y2', String(y2))
    line.setAttribute('stroke', style.color)
    line.setAttribute('stroke-width', String(style.width))
    line.setAttribute('vector-effect', 'non-scaling-stroke')
    return line
}

function getDividerStyle(k) {
    return DIVIDER_STYLES[k - 1] || { width: 1, color: 'hsl(210 50% 60%)' }
}

function applyGroupStyles() {
    const occupancy = {}

    gGroups.forEach((group) => {
        group.cells.forEach((cell) => {
            occupancy[cellKey(cell.row, cell.col)] = group.id
        })
    })

    if (gDraftCells) {
        gDraftCells.forEach((key) => {
            occupancy[key] = 'draft'
        })
    }

    document.querySelectorAll('#board td').forEach((td) => {
        const row = Number(td.dataset.row)
        const col = Number(td.dataset.col)
        const groupId = occupancy[cellKey(row, col)]

        td.classList.remove(
            'in-group',
            'is-draft',
            'blocked',
            'group-edge-n',
            'group-edge-e',
            'group-edge-s',
            'group-edge-w'
        )

        td.classList.toggle('blocked', gBlocked.has(cellKey(row, col)))

        if (!groupId) return

        td.classList.add('in-group')
        if (groupId === 'draft') td.classList.add('is-draft')
        td.style.setProperty('--group-color', getGroupColor(groupId))

        if (occupancy[cellKey(row - 1, col)] !== groupId) td.classList.add('group-edge-n')
        if (occupancy[cellKey(row, col + 1)] !== groupId) td.classList.add('group-edge-e')
        if (occupancy[cellKey(row + 1, col)] !== groupId) td.classList.add('group-edge-s')
        if (occupancy[cellKey(row, col - 1)] !== groupId) td.classList.add('group-edge-w')
    })
}

function getGroupColor(groupId) {
    if (!gGroupColors) return 'var(--group-plain-outline)'
    if (groupId === 'draft') return 'var(--group-draft)'
    return GROUP_COLORS[(groupId - 1) % GROUP_COLORS.length]
}

function getExponent(size = gSize) {
    return Math.round(Math.log2(size))
}

function getMaxDividerDepth() {
    return Math.max(0, getExponent() - 1)
}

function getPartSize(depth) {
    return 2 ** (getExponent() - depth)
}

function updateSizeControls() {
    document.getElementById('size-label').textContent = `${gSize} × ${gSize}`

    document.querySelectorAll('.size-btn').forEach((btn) => {
        btn.classList.toggle('is-active', Number(btn.dataset.size) === gSize)
    })
}

function updatePatternToggle() {
    const toggle = document.getElementById('pattern-toggle')
    const board = document.getElementById('board')

    toggle.classList.toggle('is-on', gShowPattern)
    toggle.setAttribute('aria-pressed', String(gShowPattern))
    board.classList.toggle('show-pattern', gShowPattern)
}

function updateGroupColorToggle() {
    const toggle = document.getElementById('group-color-toggle')
    const board = document.getElementById('board')

    toggle.classList.toggle('is-on', gGroupColors)
    toggle.setAttribute('aria-pressed', String(gGroupColors))
    board.classList.toggle('group-plain', !gGroupColors)
}

function updateDividerControl() {
    const maxDepth = getMaxDividerDepth()
    document.getElementById('divider-minus').disabled = gDividerDepth <= 0
    document.getElementById('divider-plus').disabled = gDividerDepth >= maxDepth
    updateDividerLabel()
}

function updateDividerLabel() {
    const label = document.getElementById('divider-value')

    if (getMaxDividerDepth() === 0) {
        label.textContent = '2 × 2'
        return
    }

    if (gDividerDepth === 0) {
        label.textContent = 'Off'
        return
    }

    const partSize = getPartSize(gDividerDepth)
    label.textContent = `${partSize} × ${partSize}`
}

function updateHistoryButtons() {
    document.getElementById('undo-btn').disabled = gPast.length === 0
    document.getElementById('redo-btn').disabled = gFuture.length === 0
    document.getElementById('clear-groups-btn').disabled = gGroups.length === 0 && gBlocked.size === 0
}
