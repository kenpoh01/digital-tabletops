import { MovementRuler, movementBlocked, tokenCenterAt } from "./ruler.js";

const MODULE_ID = "digital-tabletops-table";
const ruler = new MovementRuler(MODULE_ID);
const SOCKET_NAME = `module.${MODULE_ID}`;

let socket = null;
let reconnectTimer = null;
let lockPan = false;
let panTimer = null;
let pixelWidth = 100;
let physicalScale = 1;

Hooks.once("init", () => {
	game.settings.register(MODULE_ID, "display-width", {
		name: "Physical Width of TV:",
		hint: "(either inches or mm)",
		scope: "world",
		config: true,
		type: Number,
		default: 955,
		onChange: (value) => {
			console.log("Updating the physical display width");
			game.socket.emit(SOCKET_NAME, { action: "updateDisplay" });
		},
	});

	game.settings.register(MODULE_ID, "port-number", {
		name: "Port Number:",
		hint: "(optional - for use with the external DigitalTableTops touch program)",
		scope: "world",
		config: true,
		type: Number,
		default: 50000,
		onChange: (value) => {
			console.log(`Port changed to: ${value}`);
			if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
				socket.disconnect();
			}
			if (game.user.name.toLowerCase() === "tv") {
				connectWebSocket();
			}
		},
	});

	game.settings.register(MODULE_ID, "hideUI", {
		name: "Hide TV UI",
		hint: "Hides the UI for the TV user.",
		scope: "world",
		config: false,
		type: Boolean,
		default: true,
		onChange: (value) => {
			console.log("Hiding the UI for TV user");
			game.socket.emit(SOCKET_NAME, { action: "hideUI" });
		},
	});

	game.settings.register(MODULE_ID, "lockPan", {
		name: "Lock panning",
		hint: "Lock panning due to token movement on TV.",
		scope: "world",
		config: false,
		type: Boolean,
		default: true,
		onChange: (value) => {
			console.log("Locking pan for TV user");
			game.socket.emit(SOCKET_NAME, { action: "lockPan" });
		},
	});

	// --- Fork additions ---
	game.settings.register(MODULE_ID, "snapMode", {
		name: "Snap touch moves to grid",
		hint: "While moving: the token jumps square to square as the mini slides. When mini stops: the token follows smoothly, then snaps once the mini has been still briefly. Off: original behaviour.",
		scope: "world",
		config: true,
		type: String,
		choices: {
			live: "While moving",
			settle: "When mini stops",
			off: "Off",
		},
		default: "live",
	});

	game.settings.register(MODULE_ID, "settleDelay", {
		name: "Snap delay when mini stops (ms)",
		hint: "Used by the 'When mini stops' mode: how long a mini must be still before its token snaps.",
		scope: "world",
		config: true,
		type: Number,
		default: 300,
	});

	game.settings.register(MODULE_ID, "stickiness", {
		name: "Snap stickiness (% of a square)",
		hint: "While moving: how far past the halfway point a mini must go before its token changes square. Stops resting minis near a grid line from flickering. 0 = none, 25 = default, 45 = very sticky.",
		scope: "world",
		config: true,
		type: Number,
		range: { min: 0, max: 45, step: 5 },
		default: 25,
	});

	game.settings.register(MODULE_ID, "deadzone", {
		name: "Jitter deadzone (% of a square)",
		hint: "When mini stops / Off: touch movements smaller than this are treated as sensor noise and don't move the token. 0 = none.",
		scope: "world",
		config: true,
		type: Number,
		range: { min: 0, max: 40, step: 5 },
		default: 10,
	});

	game.settings.register(MODULE_ID, "wallsBlock", {
		name: "Walls block touch movement",
		hint: "A token won't follow its mini through a wall that blocks movement; it waits at the last legal spot until the mini comes back.",
		scope: "world",
		config: true,
		type: Boolean,
		default: true,
	});

	game.settings.register(MODULE_ID, "rulerEnabled", {
		name: "Movement ruler",
		hint: "While a mini moves its token, show the shortest path around walls from where the move started, with the distance in squares.",
		scope: "world",
		config: true,
		type: Boolean,
		default: true,
	});

	game.settings.register(MODULE_ID, "yellowExtra", {
		name: "Ruler: yellow band (squares beyond Movement)",
		hint: "Distances up to Movement are green; up to Movement + this are yellow. E.g. Movement 4 with 3 → yellow 5–7.",
		scope: "world",
		config: true,
		type: Number,
		default: 3,
	});

	game.settings.register(MODULE_ID, "redExtra", {
		name: "Ruler: red band (squares beyond Movement)",
		hint: "Up to Movement + this is red; anything further is shown as out of range. E.g. Movement 4 with 5 → red 8–9.",
		scope: "world",
		config: true,
		type: Number,
		default: 5,
	});

	game.settings.register(MODULE_ID, "rulerEndDelay", {
		name: "Ruler: movement ends after still for (ms)",
		hint: "How long a mini must stay still before the move counts as finished. The next move starts a new ruler.",
		scope: "world",
		config: true,
		type: Number,
		default: 1000,
	});

	game.settings.register(MODULE_ID, "rulerHoldTime", {
		name: "Ruler: keep showing after move ends (ms)",
		hint: "How long the finished ruler stays on screen.",
		scope: "world",
		config: true,
		type: Number,
		default: 4000,
	});

	game.settings.register(MODULE_ID, "blockTvSelection", {
		name: "Keep TV tokens unselected",
		hint: "Immediately releases any token the TV user selects, so the TV keeps the combined vision of every token it owns.",
		scope: "world",
		config: true,
		type: Boolean,
		default: true,
	});

	game.settings.register(MODULE_ID, "debugSelection", {
		name: "Debug: trace TV selections",
		hint: "Logs a stack trace in the TV browser's console whenever a token gets selected there, to show what selected it.",
		scope: "world",
		config: true,
		type: Boolean,
		default: false,
	});

	game.settings.register(MODULE_ID, "showWelcome", {
		name: "Show welcome dialog to GM",
		hint: "Show the setup dialog each time the GM logs in.",
		scope: "world",
		config: true,
		type: Boolean,
		default: true,
	});
});

function isTvUser() {
	return game.user?.name?.toLowerCase() === "tv";
}

function socketOpen() {
	return socket && socket.readyState === WebSocket.OPEN;
}

// Release any token the TV selects, so vision stays shared across all owned tokens.
Hooks.on("controlToken", (token, controlled) => {
	if (!controlled || !isTvUser()) return;
	if (game.settings.get(MODULE_ID, "debugSelection")) {
		console.trace(`[${MODULE_ID}] TV selected ${token.name}`);
	}
	if (game.settings.get(MODULE_ID, "blockTvSelection")) {
		setTimeout(() => token.release(), 0);
	}
});

// Snapped target position for a touch move, using Foundry's own grid rules.
function snapPosition(tokenDocument, x, y) {
	const token = tokenDocument.object;
	if (token?.getSnappedPosition) return token.getSnappedPosition({ x, y });
	return canvas.grid.getSnappedPoint({ x, y }, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER });
}

function sendTokenMove(id, x, y) {
	if (!socketOpen()) return;
	socket.send(JSON.stringify({ type: "TOKEN_MOVE", id, x, y }));
}

const settleTimers = new Map();

// Apply a move from the touch program, snapping according to the chosen mode.
// The touch program appears to track tokens incrementally from the positions we echo back,
// so it must always be told the raw position, never a snapped one mid-drag.
async function applyTouchMove(tokenDocument, rawX, rawY) {
	const mode = game.settings.get(MODULE_ID, "snapMode");
	const size = canvas.grid.size;
	ruler.begin(tokenDocument); // records the origin square if this starts a new movement

	// Decide where the token should go for this report.
	let target = null;
	if (mode === "live") {
		// Hysteresis: only consider a new square once the raw position is clearly past the boundary.
		const sticky = (Number(game.settings.get(MODULE_ID, "stickiness")) || 0) / 100;
		const limit = size * (0.5 + sticky);
		const moved = Math.abs(rawX - tokenDocument.x) > limit || Math.abs(rawY - tokenDocument.y) > limit;
		if (moved) target = snapPosition(tokenDocument, rawX, rawY);
	} else {
		// "off" and "settle" follow the mini, ignoring sub-deadzone sensor noise.
		const dead = size * ((Number(game.settings.get(MODULE_ID, "deadzone")) || 0) / 100);
		if (Math.abs(rawX - tokenDocument.x) > dead || Math.abs(rawY - tokenDocument.y) > dead) {
			target = { x: rawX, y: rawY };
		}
	}

	const stay = !target || (target.x === tokenDocument.x && target.y === tokenDocument.y) || touchBlocked(tokenDocument, target);
	if (stay) {
		// No save (same square, noise, or a wall in the way), but always echo the raw position
		// so the touch program keeps tracking the mini — the token resumes when the mini comes back.
		sendTokenMove(tokenDocument.id, rawX, rawY);
		ruler.touch(tokenDocument, rawX, rawY);
		return;
	}

	const options = { animate: false, dttTouch: true };
	if (mode === "live") options.dttRaw = { x: rawX, y: rawY };
	await tokenDocument.update({ x: target.x, y: target.y }, options);
	ruler.touch(tokenDocument, rawX, rawY);

	if (mode === "settle") {
		clearTimeout(settleTimers.get(tokenDocument.id));
		const delay = Math.max(50, Number(game.settings.get(MODULE_ID, "settleDelay")) || 300);
		settleTimers.set(
			tokenDocument.id,
			setTimeout(async () => {
				settleTimers.delete(tokenDocument.id);
				const snapped = snapPosition(tokenDocument, tokenDocument.x, tokenDocument.y);
				if (snapped.x === tokenDocument.x && snapped.y === tokenDocument.y) return;
				if (touchBlocked(tokenDocument, snapped)) return;
				// Normal echo: the touch program learns the snapped resting position.
				await tokenDocument.update({ x: snapped.x, y: snapped.y }, { animate: false, dttTouch: true });
				ruler.touch(tokenDocument, snapped.x, snapped.y);
			}, delay),
		);
	}
}

/** True if walls block a touch move of this token to top-left position `target`. */
function touchBlocked(tokenDocument, target) {
	if (!game.settings.get(MODULE_ID, "wallsBlock")) return false;
	const from = tokenCenterAt(tokenDocument, tokenDocument.x, tokenDocument.y);
	const to = tokenCenterAt(tokenDocument, target.x, target.y);
	return movementBlocked(from, to, tokenDocument.object);
}

Hooks.once("ready", () => {
	if (game.user.isGM && game.settings.get(MODULE_ID, "showWelcome")) {
		const displayWidth = game.settings.get(MODULE_ID, "display-width");
		new Dialog({
		title: "Digital TableTops",
		content: `<p>Welcome to the <strong>Digital TableTops</strong> module. It makes using a large format display (such as a TV, touchscreen, or projector) easier.</p><p>I sell such hardware on my website <a href="https://digitaltabletops.com" target="_blank">digitaltabletops.com</a>. If you are in the market for a wooden case to house a TV or an infrared touch frame, please consider purchasing from there. I have the lowest prices on the net! (short of DIY)</p><p>To use the module, log in as a user named "TV" on your large format display. Make sure they have ownership privileges for any tokens you want them to be able to control.</p><p>You will notice a new control group <i class="fa-solid fa-display"></i> in Foundry.</p><p><i class="fa-solid fa-eye"></i>: Toggles the visibility of the UI on the player view</p><p><i class="fa-solid fa-lock"></i>: Prevents token movement from causing the map to pan on the player view.</p><p><i class="fa-solid fa-expand-arrows-alt"></i>: Sets the scale level to 1 grid = 1 inch on the player view (note: you must set the physical display size below or in the modules settings)</p><p><i class="fa-solid fa-vector-square"></i>: Mirrors the GM's current view to the player view.</p><p><i class="fa-solid fa-crosshairs"></i>: Set the player view to coordinates clicked on inside the GM view.</p><p>Please enter the physical width of the display used as a player view (inches or mm):<input type="number" id="displayWidth" value="${displayWidth}" /></p><p>If you are using a compatible infrared touch screen, there is one more really neat trick: You can use the same computer as the GM view to control the touchscreen, without touch input stealing away the mouse cursor!</p><p>Due to limitations with Foundry's ability to communicate with USB peripherals, it requires an external program. Available on <a href="https://github.com/DigitalTableTops/digital-tabletops/releases/latest/download/DigitalTableTops.exe" target="_blank">Windows</a>, <a href="https://github.com/DigitalTableTops/digital-tabletops/releases/latest/download/DigitalTableTops.x86_64 " target="_blank">Linux</a>, and <a href="https://github.com/DigitalTableTops/digital-tabletops/releases/latest/download/MacClient.zip " target="_blank">Mac</a></p>`,
		buttons: {
		  ok: {
			label: "SAVE",
			callback: (html) => {
			  const value = html.find("#displayWidth").val();
			  game.settings.set(MODULE_ID, "display-width", Number(value));
			}
		  }
    }
  }).render(true);
	}
  
	if (game.user.name.toLowerCase() !== "tv") {
		console.log("Current user is not TV");
		return;
	}
	console.log("Digital TableTops module ready.");
	game.socket.on(SOCKET_NAME, (data) => {
		if (data.action === "panCanvas") {
			console.log("Received new map coordinates from GM");
			if (data.x !== undefined && data.y !== undefined) {
				if (data.targetWidth !== undefined && data.targetHeight !== undefined) {
					const scale = Math.min(canvas.app.screen.width / data.targetWidth, canvas.app.screen.height / data.targetHeight);
					canvas.pan({ x: data.x, y: data.y, scale: scale });
				} else {
					canvas.pan({ x: data.x, y: data.y });
				}
			}
			if (data.scale === "physical") {
				canvas.pan({ scale: physicalScale });
			}
		}
		if (data.action === "hideUI") {
			console.log("Toggling UI");
			hideUI();
		}
		if (data.action === "lockPan") {
			console.log("Locking panning");
			lockPan = game.settings.get(MODULE_ID, "lockPan");
		}
		if (data.action === "updateDisplay") {
			sendViewport();
			canvas.pan({ scale: physicalScale });
		}
	});

	if (canvas?.animatePan) {
		const originalAnimatePan = canvas.animatePan;
		canvas.animatePan = async function (options) {
			if (!lockPan) {
				console.log("Panning camera");
				return originalAnimatePan.apply(this, [options]);
			}
			console.log("Blocked camera pan");
			return Promise.resolve();
		};
	}
	connectWebSocket();
	hideUI();
	lockPan = game.settings.get(MODULE_ID, "lockPan");
});

Hooks.on("canvasReady", (canvas) => {
	if (game.user.name.toLowerCase() !== "tv") return;
	ruler.clearAll();
	canvas.tokens.releaseAll();
	sendInitialData();
});

Hooks.on("getSceneControlButtons", (controls) => {
	if (!game.user.isGM) return;
	controls.tv = {
		name: "tv",
		title: "Digital TableTops Controls",
		icon: "fa-solid fa-display",
		layer: "tokens",
		tools: {
			hideUI: {
				name: "hideUI",
				title: "Toggle visibility of UI on TV",
				icon: "fa-solid fa-eye-slash",
				toggle: true,
				active: true,
				onChange: async (toggled) => {
					ui.notifications.info("Toggling visibility of UI on TV");
					const isHidden = ui.controls.controls.tv.tools.hideUI.active;
					game.settings.set(MODULE_ID, "hideUI", isHidden);
					const btn = document.querySelector('[data-tool="hideUI"]');
					if (btn) {
						btn.classList.remove("fa-eye", "fa-eye-slash");
						btn.classList.add(isHidden ? "fa-eye-slash" : "fa-eye");
					}
				},
			},
			lockPan: {
				name: "lockPan",
				title: "Prevent panning on TV due to token movement",
				icon: "fa-solid fa-lock",
				toggle: true,
				active: true,
				onChange: async (toggled) => {
					ui.notifications.info("Preventing panning on TV due to token movement");
					const isLocked = ui.controls.controls.tv.tools.lockPan.active;
					game.settings.set(MODULE_ID, "lockPan", isLocked);
					const btn = document.querySelector('[data-tool="lockPan"]');
					if (btn) {
						btn.classList.remove("fa-lock", "fa-lock-open");
						btn.classList.add(isLocked ? "fa-lock" : "fa-lock-open");
					}
				},
			},
			scaleTV: {
				name: "scaleTV",
				title: "Scale TV to 1 physical grid unit",
				icon: "fa-solid fa-expand-arrows-alt",
				button: true,
				onChange: () => {
					ui.notifications.info("Scaling TV to 1 physical grid unit");
					game.socket.emit(SOCKET_NAME, {
						action: "panCanvas",
						scale: "physical",
					});
				},
			},
			TV2GM: {
				name: "TV2GM",
				title: "Set TV view to the same as GM view (this screen)",
				icon: "fa-solid fa-vector-square",
				button: true,
				onChange: () => {
					ui.notifications.info("Setting TV view to the same as GM view (this screen)");
					const scale = canvas.stage.scale.x;
					const { x, y } = canvas.canvasCoordinatesFromClient({ x: 0.5 * canvas.app.screen.width, y: 0.5 * canvas.app.screen.height });
					game.socket.emit(SOCKET_NAME, {
						action: "panCanvas",
						x,
						y,
						targetWidth: canvas.app.screen.width / scale,
						targetHeight: canvas.app.screen.height / scale,
					});
				},
			},
			panTV: {
				name: "panTV",
				title: "Set TV view to a specific location",
				icon: "fa-solid fa-crosshairs",
				button: true,
				onChange: () => {
					ui.notifications.info("Click anywhere to pull TV view to that lcoation");
					document.getElementById("board").addEventListener(
						"click",
						(event) => {
							const { x, y } = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
							game.socket.emit(SOCKET_NAME, {
								action: "panCanvas",
								x,
								y,
							});
						},
						{ once: true },
					);
				},
			},
		},
	};
});

Hooks.on("createToken", async (tokenDocument, options, userId) => {
	sendTokens();
});

Hooks.on("updateToken", (tokenDocument, changes, options, userId) => {
	if (game.user.name.toLowerCase() !== "tv") return;

	if (!socket || socket.readyState !== WebSocket.OPEN) {
		console.warn("Cannot update token. WebSocket is closed.");
		return;
	}

	if ("x" in changes || "y" in changes) {
		// Fork: for live-snapped touch moves, echo the raw (unsnapped) position back to the
		// touch program so its own tracking keeps advancing smoothly.
		if (options?.dttRaw) {
			sendTokenMove(tokenDocument.id, options.dttRaw.x, options.dttRaw.y);
			return;
		}
		const movementData = {
			type: "TOKEN_MOVE",
			id: tokenDocument.id,
			x: changes.x !== undefined ? changes.x : tokenDocument.x,
			y: changes.y !== undefined ? changes.y : tokenDocument.y,
		};

		socket.send(JSON.stringify(movementData));
		//console.log("Sent movement update for token: ${tokenDocument.name}");
	}
});

Hooks.on("updateActor", (tokenDocument, changes, options, userId) => {
	if (game.user.name.toLowerCase() !== "tv") return;
	sendTokens();
});

Hooks.on("canvasPan", (canvas, panData) => {
	if (game.user.name.toLowerCase() !== "tv") return;
	if (!socket || socket.readyState !== WebSocket.OPEN) return;
	if (panTimer) {
		clearTimeout(panTimer);
		panTimer = null;
	}
	panTimer = setTimeout(() => {
		panTimer = null;
		sendViewport();
	}, 1000);
});

function connectWebSocket() {
	if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
		return;
	}

	const socketUrl = "ws://localhost:" + game.settings.get(MODULE_ID, "port-number");

	console.log(`Attempting to connect to ${socketUrl}...`);
	socket = new WebSocket(socketUrl);

	socket.onopen = (event) => {
		console.log("Connected successfully");
		sendInitialData();
		if (reconnectTimer) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
		socket.send(JSON.stringify({ type: "CONNECT", user: game.user.name }));
	};

	socket.onmessage = async (event) => {
		try {
			let textData = event.data instanceof Blob ? await event.data.text() : event.data;
			const data = JSON.parse(textData);
			//console.log("Received data:", data);

			if (!canvas || !canvas.ready || !canvas.scene) {
				console.warn("Canvas is not ready.");
				return;
			}
			if (data.type === "SET_ZOOM") {
				canvas.pan({ scale: data.zoom });
			}
			if (data.id !== undefined && data.x !== undefined && data.y !== undefined) {
				const tokenDocument = canvas.scene.tokens.get(data.id);
				if (tokenDocument) {
					if (tokenDocument.isOwner) {
						await applyTouchMove(tokenDocument, data.x, data.y);
					} else {
						console.warn("User lacks permission to move token");
					}
				} else {
					console.warn("Token not found on active scene.");
				}
			}
		} catch (err) {
			console.error("Error parsing message:", err);
		}
	};

	socket.onerror = (error) => {
		console.error("WebSocket error encountered.");
	};

	socket.onclose = (event) => {
		console.warn("Connection closed. Retrying in 2 seconds...");
		scheduleReconnect();
	};
}

function scheduleReconnect() {
	if (!reconnectTimer) {
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			connectWebSocket();
		}, 2000);
	}
}

function hideUI() {
	const isHidden = game.settings.get(MODULE_ID, "hideUI");
	const styleId = "hide-ui-tv";
	let styleBlock = document.getElementById(styleId);

	if (!styleBlock) {
		styleBlock = document.createElement("style");
		styleBlock.id = styleId;
		if (isHidden) {
			styleBlock.innerHTML =
				"#ui-left, #ui-top, #ui-right, #ui-bottom, #players, #hotbar, #navigation, #controls, #sidebar, .vtt.game #logo { display: none !important; pointer-events: none !important; }";
			document.head.appendChild(styleBlock);
		} else {
			styleBlock.remove();
		}
	} else {
		styleBlock.remove();
	}
}

function sendInitialData() {
	if (!canvas || !canvas.ready || !canvas.tokens) {
		console.warn("Cannot send data: Map/Canvas is not loaded yet.");
		return;
	}
	if (!socket || socket.readyState !== WebSocket.OPEN) {
		console.warn("Cannot send viewport: WebSocket is not open.");
		return;
	}
	sendTokens();
	sendViewport();
}

function sendTokens() {
	// Fork fix: this runs on token creation in every client, but only the TV has a socket.
	if (!isTvUser() || !socketOpen() || !canvas?.ready) return;
	const tokenDataList = canvas.tokens.placeables.map((token) => {
		return {
			id: token.id,
			name: token.name,
			owner: token.document.isOwner,
			x: token.document.x,
			y: token.document.y,
			w: token.w,
			h: token.h,
		};
	});
	const message = {
		type: "INITIAL_TOKEN_COORDINATES",
		tokens: tokenDataList,
	};
	socket.send(JSON.stringify(message));
}
function sendViewport() {
	if (!canvas || !canvas.ready) return null;
	if (pixelWidth < canvas.app.screen.width) {
		pixelWidth = canvas.app.screen.width;
	}
	if (game.settings.get(MODULE_ID, "display-width") > 100)
	{
		physicalScale = 25 * pixelWidth / game.settings.get(MODULE_ID, "display-width") / canvas.dimensions.size;
	}
	else{
		physicalScale = pixelWidth / game.settings.get(MODULE_ID, "display-width") / canvas.dimensions.size;
	}
	//ui.notifications.info(`${pixelWidth}`);
	//ui.notifications.info(`${physicalScale}`);

	if (!socket || socket.readyState !== WebSocket.OPEN) {
		console.warn("Cannot send viewport: WebSocket is not open.");
		return;
	}

	const scale = canvas.stage.scale.x;
	const message = {
		type: "MAP_VIEWPORT_BOUNDS",
		left: canvas.canvasCoordinatesFromClient({ x: 0, y: 0 }).x,
		top: canvas.canvasCoordinatesFromClient({ x: 0, y: 0 }).y,
		width: canvas.app.screen.width / scale,
		height: canvas.app.screen.height / scale,
	};
	socket.send(JSON.stringify(message));
}
