import { fileHandler } from '../FileHandler.js'

const STORAGE_PREFIX = 'ograf.fakeInputs'
export const DEFAULT_FAKE_CAMERA_ID = 'fake-camera-1'
export const DEFAULT_DEBUG_SOURCE = { type: 'debug', label: 'Debug Test Pattern' }

// Capture native browser mediaDevices methods before installing any interception hooks.
const rawMediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null
const origGetUserMedia =
	rawMediaDevices && typeof rawMediaDevices.getUserMedia === 'function'
		? rawMediaDevices.getUserMedia.bind(rawMediaDevices)
		: null
const origEnumerateDevices =
	rawMediaDevices && typeof rawMediaDevices.enumerateDevices === 'function'
		? rawMediaDevices.enumerateDevices.bind(rawMediaDevices)
		: null

/**
 * Direct access to native getUserMedia (bypasses OGraf fake webcam interception & detection).
 * Used by DevTool's own Background webcam feature and Real Webcam passthrough.
 */
export async function nativeGetUserMedia(constraints) {
	if (!origGetUserMedia) {
		throw new Error('navigator.mediaDevices.getUserMedia is not available in this browser context')
	}
	return origGetUserMedia(constraints)
}

/**
 * Direct access to native enumerateDevices (bypasses OGraf fake webcam interception & detection).
 */
export async function nativeEnumerateDevices() {
	if (!origEnumerateDevices) {
		throw new Error('navigator.mediaDevices.enumerateDevices is not available in this browser context')
	}
	return origEnumerateDevices()
}

export function getFakeInputsStorageKeys(graphic, graphicManifest) {
	return [
		graphic?.path ? `${STORAGE_PREFIX}.${graphic.path}` : null,
		graphicManifest?.id ? `${STORAGE_PREFIX}.${graphicManifest.id}` : null,
		graphic?.id ? `${STORAGE_PREFIX}.${graphic.id}` : null,
	].filter(Boolean)
}

export function createDefaultFakeInputsConfig() {
	return {
		hasUsedWebcam: false,
		enabled: false,
		nextCameraNumber: 2,
		cameras: [{ deviceId: DEFAULT_FAKE_CAMERA_ID, label: 'Input 1' }],
		sources: {
			[DEFAULT_FAKE_CAMERA_ID]: { ...DEFAULT_DEBUG_SOURCE },
		},
	}
}

function sanitizeConfigForStorage(config) {
	const sanitizedSources = {}
	for (const [camId, src] of Object.entries(config.sources || {})) {
		if (!src || typeof src !== 'object') continue
		if (src.type === 'uploaded-file') {
			// Ad-hoc file input blobs cannot be restored after a full page reload, fall back to debug on next reload
			sanitizedSources[camId] = { ...DEFAULT_DEBUG_SOURCE }
		} else {
			const { blob: _blob, ...rest } = src
			sanitizedSources[camId] = rest
		}
	}
	return {
		hasUsedWebcam: Boolean(config.hasUsedWebcam),
		enabled: Boolean(config.enabled),
		nextCameraNumber: Number(config.nextCameraNumber) || 2,
		cameras: Array.isArray(config.cameras) && config.cameras.length > 0
			? config.cameras.map((c, idx) => ({
					deviceId: c.deviceId,
					label: (c.label && c.label.trim()) || `Input ${idx + 1}`,
					...(c.autoRegistered ? { autoRegistered: true } : {}),
			  }))
			: [{ deviceId: DEFAULT_FAKE_CAMERA_ID, label: 'Input 1' }],
		sources: sanitizedSources,
	}
}

export function loadStoredFakeInputsConfig(graphic, graphicManifest) {
	const keys = getFakeInputsStorageKeys(graphic, graphicManifest)
	const defaults = createDefaultFakeInputsConfig()
	for (const key of keys) {
		try {
			const raw = localStorage.getItem(key)
			if (!raw) continue
			const parsed = JSON.parse(raw)
			if (!parsed || typeof parsed !== 'object') continue

			const cameras =
				Array.isArray(parsed.cameras) && parsed.cameras.length > 0
					? parsed.cameras.map((c, idx) => {
							const legacyMatch = typeof c.label === 'string' && c.label.match(/^Fake Camera (\d+)$/)
							return {
								...c,
								label: legacyMatch ? `Input ${legacyMatch[1]}` : c.label || `Input ${idx + 1}`,
							}
					  })
					: defaults.cameras
			const sources = { ...defaults.sources, ...(parsed.sources || {}) }
			for (const cam of cameras) {
				if (!sources[cam.deviceId]) {
					sources[cam.deviceId] = { ...DEFAULT_DEBUG_SOURCE }
				}
			}

			return {
				hasUsedWebcam: Boolean(parsed.hasUsedWebcam),
				enabled: Boolean(parsed.enabled),
				nextCameraNumber: Math.max(Number(parsed.nextCameraNumber) || 2, cameras.length + 1),
				cameras,
				sources,
			}
		} catch (_err) {
			// Ignore malformed storage entries
		}
	}
	return defaults
}

export function storeFakeInputsConfig(graphic, graphicManifest, config) {
	const keys = getFakeInputsStorageKeys(graphic, graphicManifest)
	if (!keys.length) return
	const payload = JSON.stringify(sanitizeConfigForStorage(config))
	for (const key of keys) {
		try {
			localStorage.setItem(key, payload)
		} catch (_err) {
			// Ignore storage quota / private mode errors
		}
	}
}

function extractRequestedDeviceId(videoConstraints) {
	if (!videoConstraints || typeof videoConstraints !== 'object') return null
	const raw = videoConstraints.deviceId
	if (!raw) return null
	if (typeof raw === 'string') return raw.trim() || null
	if (Array.isArray(raw)) return typeof raw[0] === 'string' ? raw[0].trim() || null : null
	if (typeof raw === 'object') {
		const candidate = raw.exact !== undefined ? raw.exact : raw.ideal
		if (typeof candidate === 'string') return candidate.trim() || null
		if (Array.isArray(candidate) && typeof candidate[0] === 'string') {
			return candidate[0].trim() || null
		}
	}
	return null
}

function resolveNumericConstraint(constraint, defaultValue, minLimit, maxLimit) {
	let val = defaultValue
	if (typeof constraint === 'number' && Number.isFinite(constraint)) {
		val = constraint
	} else if (constraint && typeof constraint === 'object') {
		if (typeof constraint.exact === 'number' && Number.isFinite(constraint.exact)) {
			val = constraint.exact
		} else if (typeof constraint.ideal === 'number' && Number.isFinite(constraint.ideal)) {
			val = constraint.ideal
		} else {
			if (typeof constraint.min === 'number' && Number.isFinite(constraint.min) && val < constraint.min) {
				val = constraint.min
			}
			if (typeof constraint.max === 'number' && Number.isFinite(constraint.max) && val > constraint.max) {
				val = constraint.max
			}
		}
	}
	return Math.max(minLimit, Math.min(maxLimit, Math.round(val)))
}

function resolveVideoDimensionsAndFps(videoConstraints) {
	const isObj = videoConstraints && typeof videoConstraints === 'object'
	const rawWidth = resolveNumericConstraint(isObj ? videoConstraints.width : undefined, 1280, 64, 3840)
	const rawHeight = resolveNumericConstraint(isObj ? videoConstraints.height : undefined, 720, 64, 2160)
	const frameRate = resolveNumericConstraint(isObj ? videoConstraints.frameRate : undefined, 30, 1, 60)

	// Keep dimensions even for broad video pipeline compatibility
	const width = Math.max(64, Math.round(rawWidth / 2) * 2)
	const height = Math.max(64, Math.round(rawHeight / 2) * 2)
	return { width, height, frameRate }
}

function drawCover(ctx, media, canvasW, canvasH, mediaW, mediaH) {
	if (!mediaW || !mediaH) return
	const scale = Math.max(canvasW / mediaW, canvasH / mediaH)
	const drawW = mediaW * scale
	const drawH = mediaH * scale
	const offsetX = (canvasW - drawW) / 2
	const offsetY = (canvasH - drawH) / 2
	ctx.drawImage(media, offsetX, offsetY, drawW, drawH)
}

function drawCheckerboard(ctx, w, h, tileSize = 24) {
	ctx.fillStyle = '#18181b'
	ctx.fillRect(0, 0, w, h)
	ctx.fillStyle = '#27272a'
	for (let y = 0; y < h; y += tileSize) {
		const row = Math.floor(y / tileSize)
		for (let x = (row % 2) * tileSize; x < w; x += tileSize * 2) {
			ctx.fillRect(x, y, tileSize, tileSize)
		}
	}
}

function drawStatusMessage(ctx, w, h, title, subtitle) {
	ctx.fillStyle = '#141416'
	ctx.fillRect(0, 0, w, h)
	const fontSize = Math.max(14, Math.round(h * 0.032))
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.fillStyle = '#f4f4f5'
	ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
	ctx.fillText(title, w / 2, h / 2 - (subtitle ? fontSize * 0.7 : 0))
	if (subtitle) {
		ctx.fillStyle = '#a1a1aa'
		ctx.font = `500 ${Math.max(12, Math.round(fontSize * 0.75))}px sans-serif`
		ctx.fillText(subtitle, w / 2, h / 2 + fontSize * 0.85)
	}
}

const SMPTE_TOP_BARS = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0']
const SMPTE_CAST_BARS = ['#0000c0', '#131313', '#c000c0', '#131313', '#00c0c0', '#131313', '#c0c0c0']

export function drawDebugTestPattern(ctx, w, h, { cameraLabel = 'Input 1', frameRate = 30, frameIndex = 0, nowMs = Date.now() } = {}) {
	const topH = Math.round(h * 0.67)
	const midH = Math.round(h * 0.08)
	const botY = topH + midH
	const botH = h - botY

	// 1. Top 75% SMPTE bars
	for (let i = 0; i < 7; i++) {
		const x0 = Math.round((i * w) / 7)
		const x1 = Math.round(((i + 1) * w) / 7)
		ctx.fillStyle = SMPTE_TOP_BARS[i]
		ctx.fillRect(x0, 0, x1 - x0, topH)
	}

	// 2. Middle reverse blue cast bars
	for (let i = 0; i < 7; i++) {
		const x0 = Math.round((i * w) / 7)
		const x1 = Math.round(((i + 1) * w) / 7)
		ctx.fillStyle = SMPTE_CAST_BARS[i]
		ctx.fillRect(x0, topH, x1 - x0, midH)
	}

	// 3. Bottom PLUGE / reference blocks
	const subBlocks = [
		{ wRatio: 1.25 / 7, color: '#00214c' },
		{ wRatio: 1.25 / 7, color: '#ffffff' },
		{ wRatio: 1.25 / 7, color: '#32006a' },
		{ wRatio: 1.25 / 7, color: '#131313' },
		{ wRatio: 0.33 / 7, color: '#090909' },
		{ wRatio: 0.33 / 7, color: '#131313' },
		{ wRatio: 0.34 / 7, color: '#1d1d1d' },
		{ wRatio: 1.0 / 7, color: '#131313' },
	]
	let curX = 0
	for (const blk of subBlocks) {
		const bw = Math.ceil(w * blk.wRatio)
		ctx.fillStyle = blk.color
		ctx.fillRect(curX, botY, bw, botH)
		curX += bw
	}

	// 4. Smoothly sweeping sync indicator bar across the bottom section so motion/fps drops are easy to spot
	const cycleSec = 3.0
	const phase = ((nowMs / 1000) % cycleSec) / cycleSec
	// Ping-pong 0 -> 1 -> 0
	const pingPong = phase < 0.5 ? phase * 2 : 2 - phase * 2
	const markerW = Math.max(12, Math.round(w * 0.035))
	const markerX = Math.round(pingPong * (w - markerW))

	ctx.fillStyle = '#3b74f9'
	ctx.fillRect(markerX, botY + Math.round(botH * 0.15), markerW, Math.round(botH * 0.7))
	ctx.fillStyle = '#ffffff'
	ctx.fillRect(markerX + Math.round(markerW * 0.35), botY + Math.round(botH * 0.15), Math.max(2, Math.round(markerW * 0.3)), Math.round(botH * 0.7))

	// 5. Center HUD overlay plate with camera label, resolution/fps, and live timecode
	const boxW = Math.min(w * 0.84, Math.max(240, Math.round(w * 0.44)))
	const boxH = Math.min(h * 0.5, Math.max(86, Math.round(h * 0.22)))
	const boxX = Math.round((w - boxW) / 2)
	const boxY = Math.round((topH - boxH) / 2 + h * 0.04)

	ctx.fillStyle = 'rgba(18, 18, 20, 0.86)'
	ctx.beginPath()
	if (typeof ctx.roundRect === 'function') {
		ctx.roundRect(boxX, boxY, boxW, boxH, Math.max(6, Math.round(h * 0.012)))
	} else {
		ctx.rect(boxX, boxY, boxW, boxH)
	}
	ctx.fill()

	ctx.lineWidth = Math.max(1.5, h * 0.0025)
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)'
	ctx.stroke()

	const date = new Date(nowMs)
	const hh = String(date.getHours()).padStart(2, '0')
	const mm = String(date.getMinutes()).padStart(2, '0')
	const ss = String(date.getSeconds()).padStart(2, '0')
	const ff = String(Math.floor((date.getMilliseconds() / 1000) * frameRate)).padStart(2, '0')
	const tcStr = `${hh}:${mm}:${ss}:${ff}`

	const titleSize = Math.max(13, Math.round(boxH * 0.25))
	const tcSize = Math.max(12, Math.round(boxH * 0.22))
	const metaSize = Math.max(10, Math.round(boxH * 0.15))

	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'

	// Live red indicator dot + Camera Name
	ctx.fillStyle = '#ffffff'
	ctx.font = `700 ${titleSize}px sans-serif`
	const labelUpper = String(cameraLabel).toUpperCase()
	ctx.fillText(labelUpper, w / 2, boxY + boxH * 0.27)

	// Timecode & frame counter
	ctx.fillStyle = '#60a5fa'
	ctx.font = `700 ${tcSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
	ctx.fillText(`${tcStr}  •  F${String(frameIndex % 100000).padStart(5, '0')}`, w / 2, boxY + boxH * 0.58)

	// Resolution & FPS
	ctx.fillStyle = '#a1a1aa'
	ctx.font = `600 ${metaSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
	ctx.fillText(`FAKE WEBCAM INPUT  •  ${w}×${h} @ ${frameRate}fps`, w / 2, boxY + boxH * 0.83)
}

/**
 * Creates a renderer object `{ draw(ctx, w, h, frameMeta), dispose() }` for a given fake source configuration.
 */
function createSourceDrawer(sourceConfig) {
	const src = sourceConfig || DEFAULT_DEBUG_SOURCE
	let disposed = false
	let objectUrl = null
	let imageEl = null
	let videoEl = null
	let webcamStream = null
	let statusMessage = null

	const cleanupMedia = () => {
		if (videoEl) {
			try {
				videoEl.pause()
				videoEl.srcObject = null
				videoEl.removeAttribute('src')
				videoEl.load()
			} catch (_e) {}
			videoEl = null
		}
		if (webcamStream) {
			try {
				webcamStream.getTracks().forEach((t) => t.stop())
			} catch (_e) {}
			webcamStream = null
		}
		if (objectUrl) {
			try {
				URL.revokeObjectURL(objectUrl)
			} catch (_e) {}
			objectUrl = null
		}
		imageEl = null
	}

	const startVideoFromUrl = (url) => {
		if (disposed) return
		const vid = document.createElement('video')
		vid.crossOrigin = 'anonymous'
		vid.muted = true
		vid.loop = true
		vid.playsInline = true
		vid.autoplay = true
		vid.src = url
		vid.play().catch(() => {
			// Autoplay muted videos is permitted; ignore transient play race errors
		})
		videoEl = vid
	}

	const startImageFromUrl = (url) => {
		if (disposed) return
		const img = new Image()
		img.crossOrigin = 'anonymous'
		img.src = url
		imageEl = img
	}

	if (src.type === 'asset' && src.src) {
		const isVideo = src.mediaType === 'video' || /\.(mp4|webm|ogv)$/i.test(String(src.src))
		if (isVideo) {
			startVideoFromUrl(src.src)
		} else {
			startImageFromUrl(src.src)
		}
	} else if ((src.type === 'local-file' || src.type === 'uploaded-file') && src.blob) {
		objectUrl = URL.createObjectURL(src.blob)
		const isVideo = src.mediaType === 'video' || /\.(mp4|webm|ogv)$/i.test(String(src.key || src.label || ''))
		if (isVideo) {
			startVideoFromUrl(objectUrl)
		} else {
			startImageFromUrl(objectUrl)
		}
	} else if (src.type === 'local-file' && src.key) {
		statusMessage = { title: `Loading ${src.key}…`, subtitle: 'Resolving from local folder' }
		Promise.resolve()
			.then(async () => {
				if (fileHandler?.dirHandle) {
					if (!fileHandler.files || !fileHandler.files[src.key]) {
						await fileHandler.discoverFiles()
					}
					const entry = fileHandler.files?.[src.key]
					if (entry?.handle) {
						const fileBlob = await entry.handle.getFile()
						if (disposed) return
						statusMessage = null
						objectUrl = URL.createObjectURL(fileBlob)
						const isVideo = src.mediaType === 'video' || /\.(mp4|webm|ogv)$/i.test(src.key)
						if (isVideo) startVideoFromUrl(objectUrl)
						else startImageFromUrl(objectUrl)
						return
					}
				}
				if (!disposed) {
					statusMessage = {
						title: `Local file unavailable: ${src.key}`,
						subtitle: 'Open local folder or pick another fake input source',
					}
				}
			})
			.catch((err) => {
				if (!disposed) {
					statusMessage = { title: `Failed to load ${src.key}`, subtitle: err?.message || String(err) }
				}
			})
	} else if (src.type === 'webcam') {
		statusMessage = { title: `Connecting to ${src.label || 'Real Webcam'}…`, subtitle: '' }
		nativeGetUserMedia({
			video: src.deviceId ? { deviceId: { exact: src.deviceId } } : true,
			audio: false,
		})
			.then((s) => {
				if (disposed) {
					s.getTracks().forEach((t) => t.stop())
					return
				}
				statusMessage = null
				webcamStream = s
				const vid = document.createElement('video')
				vid.muted = true
				vid.playsInline = true
				vid.autoplay = true
				vid.srcObject = s
				vid.play().catch(() => {})
				videoEl = vid
			})
			.catch((err) => {
				if (!disposed) {
					statusMessage = {
						title: `Webcam error (${src.label || 'Real Webcam'})`,
						subtitle: err?.message || 'Permission denied or device unavailable',
					}
				}
			})
	}

	return {
		draw(ctx, w, h, frameMeta) {
			if (disposed) return

			if (src.type === 'debug' || !src.type) {
				drawDebugTestPattern(ctx, w, h, frameMeta)
				return
			}
			if (src.type === 'none') {
				drawCheckerboard(ctx, w, h)
				return
			}
			if (src.type === 'color') {
				ctx.fillStyle = src.value || '#000000'
				ctx.fillRect(0, 0, w, h)
				return
			}
			if (statusMessage) {
				drawStatusMessage(ctx, w, h, statusMessage.title, statusMessage.subtitle)
				return
			}
			if (videoEl) {
				if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
					ctx.fillStyle = '#000000'
					ctx.fillRect(0, 0, w, h)
					drawCover(ctx, videoEl, w, h, videoEl.videoWidth, videoEl.videoHeight)
				} else {
					drawStatusMessage(ctx, w, h, `Buffering ${src.label || 'video'}…`, '')
				}
				return
			}
			if (imageEl) {
				if (imageEl.complete && imageEl.naturalWidth > 0) {
					ctx.fillStyle = '#000000'
					ctx.fillRect(0, 0, w, h)
					drawCover(ctx, imageEl, w, h, imageEl.naturalWidth, imageEl.naturalHeight)
				} else {
					drawStatusMessage(ctx, w, h, `Loading ${src.label || 'image'}…`, '')
				}
				return
			}

			drawDebugTestPattern(ctx, w, h, frameMeta)
		},
		dispose() {
			disposed = true
			cleanupMedia()
		},
	}
}

function createSilentAudioTrack() {
	try {
		const AudioCtx = window.AudioContext || window.webkitAudioContext
		if (!AudioCtx) return null
		const audioCtx = new AudioCtx()
		const oscillator = audioCtx.createOscillator()
		const gain = audioCtx.createGain()
		gain.gain.value = 0
		const destination = audioCtx.createMediaStreamDestination()
		oscillator.connect(gain)
		gain.connect(destination)
		oscillator.start()

		const track = destination.stream.getAudioTracks()[0]
		if (!track) {
			audioCtx.close().catch(() => {})
			return null
		}

		let cleaned = false
		const cleanup = () => {
			if (cleaned) return
			cleaned = true
			try {
				oscillator.stop()
				oscillator.disconnect()
				gain.disconnect()
			} catch (_e) {}
			audioCtx.close().catch(() => {})
		}

		const origStop = track.stop.bind(track)
		track.stop = () => {
			origStop()
			cleanup()
		}
		track.addEventListener('ended', cleanup, { once: true })
		return track
	} catch (_err) {
		return null
	}
}

function createVirtualMediaDeviceInfo({ deviceId, label, index = 0 }) {
	const info = {
		deviceId,
		kind: 'videoinput',
		label: label || `Input ${index + 1}`,
		groupId: `fake-webcam-group-${deviceId}`,
		toJSON() {
			return {
				deviceId: this.deviceId,
				kind: this.kind,
				label: this.label,
				groupId: this.groupId,
			}
		},
	}
	if (typeof MediaDeviceInfo !== 'undefined' && MediaDeviceInfo.prototype) {
		try {
			Object.setPrototypeOf(info, MediaDeviceInfo.prototype)
		} catch (_e) {
			// Some browsers disallow setting MediaDeviceInfo prototype; plain object fallback works fine
		}
	}
	return info
}

class FakeStreamSession {
	constructor({ cameraId, cameraLabel, sourceConfig, width, height, frameRate, includeAudio, onDispose }) {
		this.cameraId = cameraId
		this.cameraLabel = cameraLabel
		this.width = width
		this.height = height
		this.frameRate = frameRate
		this.frameIndex = 0
		this.disposed = false
		this.onDispose = onDispose

		this.canvas = document.createElement('canvas')
		this.canvas.width = width
		this.canvas.height = height
		this.ctx = this.canvas.getContext('2d', { alpha: false })

		this.drawer = createSourceDrawer(sourceConfig)

		// Render initial frame synchronously before capturing stream so the very first frame is non-blank
		this._renderTick()

		const capturedStream = this.canvas.captureStream(frameRate)
		const videoTrack = capturedStream.getVideoTracks()[0]

		const tracks = []
		if (videoTrack) {
			this._patchVideoTrack(videoTrack)
			tracks.push(videoTrack)
		}

		this.audioTrack = null
		if (includeAudio) {
			this.audioTrack = createSilentAudioTrack()
			if (this.audioTrack) {
				tracks.push(this.audioTrack)
			}
		}

		this.stream = new MediaStream(tracks)

		const intervalMs = Math.max(16, Math.round(1000 / frameRate))
		this.timerId = setInterval(() => {
			this._renderTick()
		}, intervalMs)
	}

	_patchVideoTrack(videoTrack) {
		const self = this
		try {
			Object.defineProperty(videoTrack, 'label', {
				get: () => self.cameraLabel,
				configurable: true,
			})
		} catch (_e) {}

		if (typeof videoTrack.getSettings === 'function') {
			const origGetSettings = videoTrack.getSettings.bind(videoTrack)
			videoTrack.getSettings = () => ({
				...origGetSettings(),
				deviceId: self.cameraId,
				groupId: `fake-webcam-group-${self.cameraId}`,
				width: self.width,
				height: self.height,
				aspectRatio: self.width / self.height,
				frameRate: self.frameRate,
			})
		}

		const origStop = videoTrack.stop.bind(videoTrack)
		videoTrack.stop = () => {
			origStop()
			self.dispose()
		}
		videoTrack.addEventListener('ended', () => self.dispose(), { once: true })
		this.videoTrack = videoTrack
	}

	_renderTick() {
		if (this.disposed || !this.ctx) return
		this.drawer.draw(this.ctx, this.width, this.height, {
			cameraLabel: this.cameraLabel,
			frameRate: this.frameRate,
			frameIndex: this.frameIndex++,
			nowMs: Date.now(),
		})
	}

	setSource(newSourceConfig) {
		if (this.disposed) return
		const prevDrawer = this.drawer
		this.drawer = createSourceDrawer(newSourceConfig)
		prevDrawer?.dispose()
		this._renderTick()
	}

	setCameraLabel(newLabel) {
		this.cameraLabel = newLabel
	}

	dispose() {
		if (this.disposed) return
		this.disposed = true
		if (this.timerId) {
			clearInterval(this.timerId)
			this.timerId = null
		}
		this.drawer?.dispose()
		this.drawer = null

		if (this.videoTrack && this.videoTrack.readyState === 'live') {
			try {
				this.videoTrack.stop()
			} catch (_e) {}
		}
		if (this.audioTrack && this.audioTrack.readyState === 'live') {
			try {
				this.audioTrack.stop()
			} catch (_e) {}
		}

		if (this.onDispose) {
			const cb = this.onDispose
			this.onDispose = null
			cb(this)
		}
	}
}

class FakeWebcamManager {
	constructor() {
		this._installed = false
		this._realtimeActive = false
		this._graphic = null
		this._graphicManifest = null
		this._config = createDefaultFakeInputsConfig()
		this._activeSessions = new Set()
		this._requestedCameraIdsInSession = new Set()
		this._hadUninterceptedAttempt = false
		this._listeners = new Set()
	}

	install() {
		if (this._installed) return
		if (!rawMediaDevices) return
		this._installed = true

		const manager = this

		const hookedGetUserMedia = async function (constraints) {
			return manager._handleGetUserMedia(constraints)
		}

		const hookedEnumerateDevices = async function () {
			return manager._handleEnumerateDevices()
		}

		try {
			Object.defineProperty(rawMediaDevices, 'getUserMedia', {
				configurable: true,
				writable: true,
				value: hookedGetUserMedia,
			})
		} catch (_e) {
			rawMediaDevices.getUserMedia = hookedGetUserMedia
		}

		try {
			Object.defineProperty(rawMediaDevices, 'enumerateDevices', {
				configurable: true,
				writable: true,
				value: hookedEnumerateDevices,
			})
		} catch (_e) {
			rawMediaDevices.enumerateDevices = hookedEnumerateDevices
		}
	}

	/**
	 * Bind the manager to the currently open GraphicTester graphic and mode.
	 */
	configureContext({ graphic, graphicManifest, isRealtime }) {
		this.install()

		const prevGraphicPath = this._graphic?.path
		const nextGraphicPath = graphic?.path
		const graphicChanged = prevGraphicPath !== nextGraphicPath

		this._graphic = graphic || null
		this._graphicManifest = graphicManifest || graphic?.manifest || null

		if (graphicChanged) {
			this.stopAllActiveStreams()
			this._requestedCameraIdsInSession.clear()
			this._hadUninterceptedAttempt = false
			this._config = this._graphic
				? loadStoredFakeInputsConfig(this._graphic, this._graphicManifest)
				: createDefaultFakeInputsConfig()
		} else if (graphicManifest && this._graphic) {
			// Manifest may load asynchronously after initial mount; merge stored state if manifest.id matched an entry
			const stored = loadStoredFakeInputsConfig(this._graphic, this._graphicManifest)
			if (stored.hasUsedWebcam && !this._config.hasUsedWebcam) {
				this._config = {
					...stored,
					sources: { ...stored.sources, ...this._config.sources },
				}
			}
			// Also persist under manifest.id key if we already detected usage
			if (this._config.hasUsedWebcam) {
				storeFakeInputsConfig(this._graphic, this._graphicManifest, this._config)
			}
		}

		const wasRealtime = this._realtimeActive
		this._realtimeActive = Boolean(isRealtime && this._graphic)

		if (wasRealtime && !this._realtimeActive) {
			this.stopAllActiveStreams()
		}

		this._emitChange()
	}

	clearContext() {
		this._realtimeActive = false
		this._graphic = null
		this._graphicManifest = null
		this._requestedCameraIdsInSession.clear()
		this._hadUninterceptedAttempt = false
		this.stopAllActiveStreams()
		this._emitChange()
	}

	onGraphicCleared() {
		this._requestedCameraIdsInSession.clear()
		this._hadUninterceptedAttempt = false
		this.stopAllActiveStreams()
		this._emitChange()
	}

	stopAllActiveStreams() {
		if (this._activeSessions.size === 0) return
		for (const session of Array.from(this._activeSessions)) {
			session.dispose()
		}
		this._activeSessions.clear()
		this._emitChange()
	}

	getSnapshot() {
		const activeCounts = {}
		for (const session of this._activeSessions) {
			activeCounts[session.cameraId] = (activeCounts[session.cameraId] || 0) + 1
		}
		return {
			config: this._config,
			activeCounts,
			totalActiveStreams: this._activeSessions.size,
			requestedCameraIds: Array.from(this._requestedCameraIdsInSession),
			hadUninterceptedAttempt: this._hadUninterceptedAttempt,
		}
	}

	subscribe(listener) {
		this._listeners.add(listener)
		return () => {
			this._listeners.delete(listener)
		}
	}

	_emitChange() {
		const snapshot = this.getSnapshot()
		for (const listener of Array.from(this._listeners)) {
			try {
				listener(snapshot)
			} catch (err) {
				console.error('Error in FakeWebcamManager listener:', err)
			}
		}
	}

	_persistAndEmit() {
		if (this._graphic) {
			storeFakeInputsConfig(this._graphic, this._graphicManifest, this._config)
		}
		this._emitChange()
	}

	_dispatchDeviceChange() {
		if (!rawMediaDevices || typeof rawMediaDevices.dispatchEvent !== 'function') return
		try {
			rawMediaDevices.dispatchEvent(new Event('devicechange'))
		} catch (_e) {
			// Ignore environments where Event dispatch on mediaDevices is unsupported
		}
	}

	setEnabled(enabled) {
		const nextEnabled = Boolean(enabled)
		if (this._config.enabled === nextEnabled) return
		this._config = {
			...this._config,
			enabled: nextEnabled,
		}
		this._persistAndEmit()
		this._dispatchDeviceChange()
	}

	addVirtualCamera() {
		let labelNum = 1
		let deviceId = `fake-camera-${labelNum}`
		while (
			this._config.cameras.some(
				(c) => c.deviceId === deviceId || (c.label && c.label.trim().toLowerCase() === `input ${labelNum}`)
			)
		) {
			labelNum++
			deviceId = `fake-camera-${labelNum}`
		}
		const newCamera = {
			deviceId,
			label: `Input ${labelNum}`,
		}
		this._config = {
			...this._config,
			nextCameraNumber: Math.max(this._config.nextCameraNumber || 2, labelNum + 1),
			cameras: [...this._config.cameras, newCamera],
			sources: {
				...this._config.sources,
				[deviceId]: { ...DEFAULT_DEBUG_SOURCE },
			},
		}
		this._persistAndEmit()
		if (this._config.enabled) {
			this._dispatchDeviceChange()
		}
		return newCamera
	}

	removeVirtualCamera(deviceId) {
		if (this._config.cameras.length <= 1) return
		const filtered = this._config.cameras.filter((c) => c.deviceId !== deviceId)
		if (filtered.length === this._config.cameras.length) return

		// Stop any active fake streams bound to this removed camera
		for (const session of Array.from(this._activeSessions)) {
			if (session.cameraId === deviceId) {
				session.dispose()
			}
		}

		const nextSources = { ...this._config.sources }
		delete nextSources[deviceId]
		this._requestedCameraIdsInSession.delete(deviceId)

		this._config = {
			...this._config,
			cameras: filtered,
			sources: nextSources,
		}
		this._persistAndEmit()
		if (this._config.enabled) {
			this._dispatchDeviceChange()
		}
	}

	renameVirtualCamera(deviceId, newLabel, { emitDeviceChange = false } = {}) {
		const idx = this._config.cameras.findIndex((c) => c.deviceId === deviceId)
		if (idx === -1) return

		const nextLabel = String(newLabel ?? '')
		const effectiveLabel = nextLabel.trim() || `Input ${idx + 1}`
		const currentCam = this._config.cameras[idx]

		if (currentCam.label !== nextLabel) {
			const updatedCameras = [...this._config.cameras]
			updatedCameras[idx] = {
				...currentCam,
				label: nextLabel,
			}
			this._config = {
				...this._config,
				cameras: updatedCameras,
			}

			for (const session of this._activeSessions) {
				if (session.cameraId === deviceId) {
					session.setCameraLabel(effectiveLabel)
				}
			}

			this._persistAndEmit()
		}

		if (emitDeviceChange && this._config.enabled) {
			this._dispatchDeviceChange()
		}
	}

	setCameraSource(deviceId, sourceConfig) {
		const normalized = sourceConfig || { ...DEFAULT_DEBUG_SOURCE }
		this._config = {
			...this._config,
			sources: {
				...this._config.sources,
				[deviceId]: normalized,
			},
		}

		// Hot-swap all running canvas streams for this camera without reloading the graphic
		for (const session of this._activeSessions) {
			if (session.cameraId === deviceId) {
				session.setSource(normalized)
			}
		}

		this._persistAndEmit()
	}

	_markWebcamDetected() {
		if (!this._config.hasUsedWebcam) {
			this._config = {
				...this._config,
				hasUsedWebcam: true,
			}
			this._persistAndEmit()
		}
	}

	_ensureCameraSlotForRequest(requestedDeviceId) {
		const defaultCam = this._config.cameras[0] || {
			deviceId: DEFAULT_FAKE_CAMERA_ID,
			label: 'Input 1',
		}

		if (!requestedDeviceId) {
			return defaultCam
		}

		const existing = this._config.cameras.find((c) => c.deviceId === requestedDeviceId)
		if (existing) {
			return existing
		}

		// Auto-register any explicit deviceId requested by the graphic so exact constraints succeed and get a UI tab
		const shortId =
			requestedDeviceId.length > 14 ? `${requestedDeviceId.slice(0, 12)}…` : requestedDeviceId
		const autoCam = {
			deviceId: requestedDeviceId,
			label: `Camera (${shortId})`,
			autoRegistered: true,
		}
		this._config = {
			...this._config,
			cameras: [...this._config.cameras, autoCam],
			sources: {
				...this._config.sources,
				[requestedDeviceId]: this._config.sources[requestedDeviceId] || { ...DEFAULT_DEBUG_SOURCE },
			},
		}
		this._persistAndEmit()
		return autoCam
	}

	async _handleEnumerateDevices() {
		if (!this._realtimeActive) {
			return nativeEnumerateDevices()
		}

		this._markWebcamDetected()

		if (!this._config.enabled) {
			this._hadUninterceptedAttempt = true
			this._emitChange()
			return nativeEnumerateDevices()
		}

		// Keep non-videoinput devices (microphones / speakers) from native enumerateDevices,
		// while replacing all videoinput entries with our virtual cameras.
		let nonVideoDevices = []
		try {
			const realDevices = await nativeEnumerateDevices()
			nonVideoDevices = realDevices.filter((d) => d.kind !== 'videoinput')
		} catch (_e) {
			nonVideoDevices = []
		}

		const virtualVideoDevices = this._config.cameras.map((cam, idx) =>
			createVirtualMediaDeviceInfo({
				deviceId: cam.deviceId,
				label: cam.label,
				index: idx,
			})
		)

		return [...virtualVideoDevices, ...nonVideoDevices]
	}

	async _handleGetUserMedia(constraints) {
		const wantsVideo = Boolean(constraints && constraints.video)
		if (!this._realtimeActive || !wantsVideo) {
			return nativeGetUserMedia(constraints)
		}

		this._markWebcamDetected()

		const requestedDeviceId = extractRequestedDeviceId(constraints.video)
		const targetCamera = this._ensureCameraSlotForRequest(requestedDeviceId)
		this._requestedCameraIdsInSession.add(targetCamera.deviceId)

		if (!this._config.enabled) {
			this._hadUninterceptedAttempt = true
			this._emitChange()
			return nativeGetUserMedia(constraints)
		}

		const { width, height, frameRate } = resolveVideoDimensionsAndFps(constraints.video)
		const includeAudio = Boolean(constraints.audio)
		const sourceConfig = this._config.sources[targetCamera.deviceId] || DEFAULT_DEBUG_SOURCE
		const camIndex = Math.max(
			0,
			this._config.cameras.findIndex((c) => c.deviceId === targetCamera.deviceId)
		)
		const cameraLabel = (targetCamera.label && targetCamera.label.trim()) || `Input ${camIndex + 1}`

		const session = new FakeStreamSession({
			cameraId: targetCamera.deviceId,
			cameraLabel,
			sourceConfig,
			width,
			height,
			frameRate,
			includeAudio,
			onDispose: (disposedSession) => {
				this._activeSessions.delete(disposedSession)
				this._emitChange()
			},
		})

		this._activeSessions.add(session)
		this._hadUninterceptedAttempt = false
		this._emitChange()

		return session.stream
	}
}

export const fakeWebcamManager = new FakeWebcamManager()
fakeWebcamManager.install()
