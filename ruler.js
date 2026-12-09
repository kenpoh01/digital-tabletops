/*
 * Movement ruler + wall collision for the Digital Tabletops table fork.
 *
 * Grid A* pathfinding adapted from SharedControl by Gordon Shryock
 * (https://github.com/sgshryock/shared-control), MIT License — see THIRD_PARTY_NOTICES.md.
 */

const MAX_PATHFINDING_ITERATIONS = 5000;
let collisionWarned = false;

/* ---------------------------------------------------------------- */
/*  Movement speed lookup (system-specific; extend here for others)  */
/* ---------------------------------------------------------------- */

/**
 * Movement in grid squares for a token, or null if unknown.
 * Order: token flag override → system-specific field.
 */
export function getMovement(tokenDocument, moduleId) {
	const override = tokenDocument.getFlag?.(moduleId, "movement");
	if (Number.isFinite(Number(override)) && override !== null && override !== "") return Number(override);

	const actor = tokenDocument.actor;
	if (!actor) return null;
	let value = null;
	switch (game.system.id) {
		case "foundry-fe2":
			// Characters and NPCs: Mobility plus effect modifiers, computed by the system.
			value =
				actor._computed?.movement ??
				actor.system?.attributes?.mobility?.current ??
				actor.system?.fight?.movement?.value ??
				null;
			break;
		case "draw-steel":
			value = actor.system?.movement?.value ?? null;
			break;
		default:
			value = null;
	}
	value = Number(value);
	return Number.isFinite(value) && value > 0 ? value : null;
}

/* ---------------------------------------------------------------- */
/*  Geometry helpers                                                 */
/* ---------------------------------------------------------------- */

/** Centre of a token if its top-left were at (x, y). */
export function tokenCenterAt(tokenDocument, x, y) {
	const size = canvas.grid.size;
	return {
		x: x + ((tokenDocument.width ?? 1) * size) / 2,
		y: y + ((tokenDocument.height ?? 1) * size) / 2,
	};
}

function segmentsIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
	const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
	if (Math.abs(denom) < 1e-9) return false;
	const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
	const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;
	return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
}

/** Manual fallback: does any movement-blocking wall cross the segment a→b? */
function wallsBlockManually(a, b) {
	for (const wall of canvas.walls?.placeables ?? []) {
		const doc = wall.document;
		if (doc.door && doc.ds === CONST.WALL_DOOR_STATES.OPEN) continue;
		if (doc.move === (CONST.WALL_MOVEMENT_TYPES?.NONE ?? 0)) continue;
		const c = doc.c;
		if (segmentsIntersect(a.x, a.y, b.x, b.y, c[0], c[1], c[2], c[3])) return true;
	}
	return false;
}

/**
 * True if a movement-blocking wall lies between points a and b.
 * Uses Foundry's own collision test (handles doors, one-way walls, wall restrictions),
 * falling back to a plain segment test.
 */
export function movementBlocked(a, b, token = null) {
	if (a.x === b.x && a.y === b.y) return false;
	try {
		if (token?.checkCollision) {
			return !!token.checkCollision(b, { origin: a, type: "move", mode: "any" });
		}
		const backend = CONFIG.Canvas?.polygonBackends?.move;
		if (backend?.testCollision) return !!backend.testCollision(a, b, { type: "move", mode: "any" });
	} catch (err) {
		if (!collisionWarned) {
			collisionWarned = true;
			console.warn("digital-tabletops-table | collision test failed, using fallback wall check", err);
		}
	}
	return wallsBlockManually(a, b);
}

/* ---------------------------------------------------------------- */
/*  A* pathfinding over grid offsets                                 */
/* ---------------------------------------------------------------- */

function sceneRect() {
	return canvas.dimensions?.sceneRect ?? canvas.dimensions?.rect ?? null;
}

function offsetInScene(offset) {
	const r = sceneRect();
	if (!r) return true;
	const c = canvas.grid.getCenterPoint(offset);
	return c.x >= r.x && c.x <= r.x + r.width && c.y >= r.y && c.y <= r.y + r.height;
}

function neighbors(offset) {
	if (canvas.grid.getAdjacentOffsets) return canvas.grid.getAdjacentOffsets(offset);
	const { i, j } = offset;
	return [
		{ i: i + 1, j }, { i: i - 1, j }, { i, j: j + 1 }, { i, j: j - 1 },
		{ i: i + 1, j: j + 1 }, { i: i - 1, j: j - 1 }, { i: i + 1, j: j - 1 }, { i: i - 1, j: j + 1 },
	];
}

/**
 * Shortest grid path (array of offsets, start included) that doesn't cross
 * movement-blocking walls, or null if none.
 */
export function findPath(start, end, token = null) {
	const key = (o) => `${o.i},${o.j}`;
	if (start.i === end.i && start.j === end.j) return [start];
	if (!offsetInScene(end)) return null;

	const hex = canvas.grid.isHexagonal;
	const heuristic = (a, b) => {
		const dx = Math.abs(a.i - b.i);
		const dy = Math.abs(a.j - b.j);
		return hex ? Math.max(dx, dy) : Math.max(dx, dy) + 0.0001 * Math.min(dx, dy);
	};
	// Slight diagonal penalty prefers straight lines on ties; true cost is measured by Foundry afterwards.
	const stepCost = (a, b) => (!hex && a.i !== b.i && a.j !== b.j ? 1.0001 : 1);

	const open = [start];
	const openKeys = new Set([key(start)]);
	const closed = new Set();
	const cameFrom = new Map();
	const g = new Map([[key(start), 0]]);
	const f = new Map([[key(start), heuristic(start, end)]]);

	let iterations = 0;
	while (open.length && iterations++ < MAX_PATHFINDING_ITERATIONS) {
		let best = 0;
		for (let n = 1; n < open.length; n++) if (f.get(key(open[n])) < f.get(key(open[best]))) best = n;
		const current = open.splice(best, 1)[0];
		const ck = key(current);
		openKeys.delete(ck);

		if (current.i === end.i && current.j === end.j) {
			const path = [current];
			let k = ck;
			while (cameFrom.has(k)) {
				const prev = cameFrom.get(k);
				path.unshift(prev);
				k = key(prev);
			}
			return path;
		}
		closed.add(ck);

		const cc = canvas.grid.getCenterPoint(current);
		for (const nb of neighbors(current)) {
			const nk = key(nb);
			if (closed.has(nk)) continue;
			if (!offsetInScene(nb)) {
				closed.add(nk);
				continue;
			}
			if (movementBlocked(cc, canvas.grid.getCenterPoint(nb), token)) continue;
			const tentative = g.get(ck) + stepCost(current, nb);
			if (openKeys.has(nk) && tentative >= (g.get(nk) ?? Infinity)) continue;
			cameFrom.set(nk, current);
			g.set(nk, tentative);
			f.set(nk, tentative + heuristic(nb, end));
			if (!openKeys.has(nk)) {
				open.push(nb);
				openKeys.add(nk);
			}
		}
	}
	return null;
}

/** Path length in grid spaces, using Foundry's measurement (respects the diagonal rule). */
function measureSpaces(points) {
	try {
		const result = canvas.grid.measurePath(points);
		if (Number.isFinite(result?.spaces)) return result.spaces;
		if (Number.isFinite(result?.distance)) return result.distance / canvas.grid.distance;
	} catch (err) {
		/* fall through */
	}
	return Math.max(0, points.length - 1);
}

/* ---------------------------------------------------------------- */
/*  Movement ruler                                                   */
/* ---------------------------------------------------------------- */

const COLORS = {
	green: 0x2ecc40,
	yellow: 0xffdc00,
	red: 0xff4136,
	over: 0x85144b,
	neutral: 0x00cccc,
	blocked: 0xff4136,
};

export class MovementRuler {
	constructor(moduleId) {
		this.moduleId = moduleId;
		this.sessions = new Map(); // tokenId -> { originOffset, lastRaw, endTimer, clearTimer, graphics, label, lastKey }
	}

	setting(name) {
		return game.settings.get(this.moduleId, name);
	}

	/**
	 * Called with the token's position BEFORE a touch move is applied.
	 * Starts a session (recording the origin square) if none is active.
	 */
	begin(tokenDocument) {
		if (!this.setting("rulerEnabled")) return;
		let s = this.sessions.get(tokenDocument.id);
		if (s && !s.ended) return;
		if (s) this.#destroy(tokenDocument.id);
		const origin = tokenCenterAt(tokenDocument, tokenDocument.x, tokenDocument.y);
		s = { originOffset: canvas.grid.getOffset(origin), lastRaw: null, ended: false, lastKey: null };
		this.sessions.set(tokenDocument.id, s);
	}

	/**
	 * Called on every touch report for a token. Real movement (beyond sensor noise)
	 * keeps the session alive; the ruler is redrawn whenever the token's square changes.
	 */
	touch(tokenDocument, rawX, rawY) {
		const s = this.sessions.get(tokenDocument.id);
		if (!s || s.ended) return;
		const noise = canvas.grid.size * 0.15;
		if (!s.lastRaw || Math.abs(rawX - s.lastRaw.x) > noise || Math.abs(rawY - s.lastRaw.y) > noise) {
			s.lastRaw = { x: rawX, y: rawY };
			clearTimeout(s.endTimer);
			const endDelay = Math.max(200, Number(this.setting("rulerEndDelay")) || 1000);
			s.endTimer = setTimeout(() => this.#end(tokenDocument.id), endDelay);
		}
		this.#draw(tokenDocument, s);
	}

	#end(tokenId) {
		const s = this.sessions.get(tokenId);
		if (!s) return;
		s.ended = true;
		const hold = Math.max(0, Number(this.setting("rulerHoldTime")) || 0);
		s.clearTimer = setTimeout(() => this.#destroy(tokenId), hold);
	}

	#destroy(tokenId) {
		const s = this.sessions.get(tokenId);
		if (!s) return;
		clearTimeout(s.endTimer);
		clearTimeout(s.clearTimer);
		if (s.graphics && !s.graphics.destroyed) s.graphics.destroy();
		if (s.label && !s.label.destroyed) s.label.destroy();
		this.sessions.delete(tokenId);
	}

	clearAll() {
		for (const id of [...this.sessions.keys()]) this.#destroy(id);
	}

	#bandColor(spaces, movement) {
		if (!movement) return COLORS.neutral;
		const yellow = movement + (Number(this.setting("yellowExtra")) || 0);
		const red = movement + (Number(this.setting("redExtra")) || 0);
		if (spaces <= movement) return COLORS.green;
		if (spaces <= yellow) return COLORS.yellow;
		if (spaces <= red) return COLORS.red;
		return COLORS.over;
	}

	#draw(tokenDocument, s) {
		const center = tokenCenterAt(tokenDocument, tokenDocument.x, tokenDocument.y);
		const current = canvas.grid.getOffset(center);
		const k = `${current.i},${current.j}`;
		if (k === s.lastKey) return;
		s.lastKey = k;

		if (!s.graphics) {
			s.graphics = new PIXI.Graphics();
			canvas.controls.addChild(s.graphics);
		}
		if (!s.label) {
			s.label = new PIXI.Text("", {
				fontFamily: "Signika, sans-serif",
				fontSize: Math.round(canvas.grid.size * 0.45),
				fontWeight: "bold",
				fill: 0xffffff,
				stroke: 0x000000,
				strokeThickness: 5,
			});
			s.label.anchor.set(0.5, 1);
			canvas.controls.addChild(s.label);
		}
		const gfx = s.graphics;
		gfx.clear();

		if (current.i === s.originOffset.i && current.j === s.originOffset.j) {
			s.label.visible = false;
			return;
		}

		const path = findPath(s.originOffset, current, tokenDocument.object);
		const end = canvas.grid.getCenterPoint(current);
		s.label.position.set(end.x, end.y - canvas.grid.size * 0.5);
		s.label.visible = true;

		if (!path) {
			const start = canvas.grid.getCenterPoint(s.originOffset);
			gfx.lineStyle(4, COLORS.blocked, 0.9).moveTo(start.x, start.y).lineTo(end.x, end.y);
			s.label.text = "blocked";
			return;
		}

		const points = path.map((o) => canvas.grid.getCenterPoint(o));
		const spaces = Math.round(measureSpaces(points));
		const movement = getMovement(tokenDocument, this.moduleId);
		const color = this.#bandColor(spaces, movement);

		// Shade each square on the route (excluding the origin), then a centre line on top.
		gfx.lineStyle(0);
		const shape = canvas.grid.isHexagonal ? canvas.grid.getShape?.() : null;
		for (const o of path.slice(1)) {
			const c = canvas.grid.getCenterPoint(o);
			gfx.beginFill(color, 0.35);
			if (shape?.length) {
				gfx.drawPolygon(shape.map((p) => new PIXI.Point(c.x + p.x, c.y + p.y)));
			} else {
				const half = canvas.grid.size / 2;
				gfx.drawRect(c.x - half, c.y - half, canvas.grid.size, canvas.grid.size);
			}
			gfx.endFill();
		}
		gfx.lineStyle(3, color, 0.9).moveTo(points[0].x, points[0].y);
		for (const p of points.slice(1)) gfx.lineTo(p.x, p.y);

		s.label.text = movement ? `${spaces} / ${movement}` : `${spaces}`;
	}
}
